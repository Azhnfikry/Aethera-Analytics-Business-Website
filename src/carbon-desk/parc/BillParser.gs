/**
 * BillParser.gs - rule-based bill reader (no LLM), run on the server when a bill arrives by email.
 *
 * JavaScript port of the TNB, Air Selangor, IWK and waste-record rules in ocr/bill_extractor.py, using
 * pdf.js for the PDF text layer instead of pdfplumber. pdf.js itself is large, so it is not loaded on
 * every run: PdfLib.html holds it and loadPdfJs_() (Intake.gs) evaluates it only when an email brings a PDF.
 * Fields are found relative to their printed labels ("NO. AKAUN", "TARIF", "ALAMAT PREMIS"...) and by
 * line patterns, so small layout shifts between bill versions do not break it. Waste tables are read by
 * column position (blank cells leave no text).
 * Output matches to_ledger() in the Python engine:
 *   { doc_type, has_text, data_type, account_no, invoice_no, bill_date, period_start, period_end,
 *     quantity, unit, amount_rm, location, postcode, state, tariff, checks, missing_fields, confidence,
 *     rows: [every Ledger row of the document, each shaped like the above] }
 *
 * Tested against ocr/samples + ocr/tests/expected.json by webtest/test_parser.js (run: cd webtest; npm test).
 */
(function (root) {
  'use strict';

  var MONEY = '-?[\\d,]+\\.\\d{2}';
  var REQUIRED = ['account_no', 'period_start', 'period_end', 'quantity', 'amount_rm'];

  // ---------------------------------------------------------------- PDF -> pages of words and lines

  /** Reads a PDF (Uint8Array) with pdf.js into [{width, height, words:[{text,x0,x1,top}], lines:[...]}]. */
  async function readPdf(pdfjsLib, data) {
    var doc = await pdfjsLib.getDocument({ data: data, verbosity: 0 }).promise;
    var pages = [];
    for (var p = 1; p <= doc.numPages; p++) {
      var page = await doc.getPage(p);
      var vp = page.getViewport({ scale: 1 });
      var tc = await page.getTextContent();
      var words = [];
      tc.items.forEach(function (it) {
        if (!it.str || !it.str.trim()) return;
        var t = it.transform;
        if (Math.abs(t[1]) > 0.5) return;          // rotated text: not used by TNB / Air Selangor rules
        var x = t[4], top = vp.height - t[5];      // top = baseline measured from the top of the page
        var charW = it.str.length ? it.width / it.str.length : 0;
        var re = /\S+/g, m;
        while ((m = re.exec(it.str))) {
          var x0 = x + m.index * charW;
          words.push({ text: m[0], x0: x0, x1: x0 + m[0].length * charW, top: top });
        }
      });
      pages.push({ width: vp.width, height: vp.height, words: words, lines: groupLines(words) });
    }
    return pages;
  }

  /** Groups words into reading-order lines (same baseline within 3 pt), like pdfplumber's extract_text. */
  function groupLines(words) {
    var sorted = words.slice().sort(function (a, b) { return a.top - b.top || a.x0 - b.x0; });
    var lines = [];
    sorted.forEach(function (w) {
      var last = lines[lines.length - 1];
      if (last && Math.abs(w.top - last.top) <= 3) last.words.push(w);
      else lines.push({ top: w.top, words: [w] });
    });
    lines.forEach(function (l) {
      l.words.sort(function (a, b) { return a.x0 - b.x0; });
      l.text = l.words.map(function (w) { return w.text; }).join(' ');
    });
    return lines;
  }

  function pageText(page) { return page ? page.lines.map(function (l) { return l.text; }).join('\n') : ''; }

  /** First word of a (possibly multi-word) label, e.g. "ALAMAT PREMIS", within an optional x range. */
  function findLabel(page, label, xMin, xMax) {
    var parts = label.split(' ');
    xMin = xMin === undefined ? -1 : xMin; xMax = xMax === undefined ? 1e9 : xMax;
    for (var i = 0; i < page.lines.length; i++) {
      var ws = page.lines[i].words;
      for (var j = 0; j + parts.length <= ws.length; j++) {
        if (ws[j].x0 < xMin || ws[j].x0 >= xMax) continue;
        var ok = true;
        for (var k = 0; k < parts.length; k++) if (ws[j + k].text !== parts[k]) { ok = false; break; }
        if (ok) return ws[j];
      }
    }
    return null;
  }

  /** The line of text printed just below a label, in the label's column. */
  function valueBelow(page, label, colWidth, maxGap) {
    var a = findLabel(page, label);
    if (!a) return null;
    colWidth = colWidth || 140; maxGap = maxGap || 20;
    var below = page.words.filter(function (w) {
      return w.x0 >= a.x0 - 5 && w.x0 < a.x0 + colWidth && w.top > a.top + 3 && w.top <= a.top + maxGap;
    });
    if (!below.length) return null;
    var first = Math.min.apply(null, below.map(function (w) { return w.top; }));
    return below.filter(function (w) { return Math.abs(w.top - first) <= 3; })
      .sort(function (x, y) { return x.x0 - y.x0; }).map(function (w) { return w.text; }).join(' ');
  }

  /** Multi-line block (an address) under a label, until a vertical gap larger than maxLineGap. */
  function blockBelow(page, label, colWidth, maxLineGap, xMin, xMax) {
    var a = findLabel(page, label, xMin, xMax);
    if (!a) return [];
    maxLineGap = maxLineGap || 16;
    var col = page.words.filter(function (w) {
      return w.x0 >= a.x0 - 5 && w.x0 < a.x0 + colWidth && w.top > a.top + 3;
    });
    var lines = groupLines(col), out = [], prevTop = a.top;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].top - prevTop > maxLineGap) break;
      out.push(lines[i].text);
      prevTop = lines[i].top;
    }
    return out;
  }

  // ---------------------------------------------------------------- small helpers

  function search(re, text) { var m = re.exec(text); return m ? m[1].trim() : null; }
  function num(s) {
    if (s === null || s === undefined) return null;
    var n = parseFloat(String(s).replace(/,/g, '').replace(/RM/gi, '').trim());
    return isNaN(n) ? null : n;
  }
  function iso(d) {
    var m = /^\s*(\d{2})[./](\d{2})[./](\d{4})\s*$/.exec(d || '');
    return m ? m[3] + '-' + m[2] + '-' + m[1] : null;
  }
  function close(a, b, tol) { return a !== null && b !== null && Math.abs(a - b) <= (tol || 0.011); }
  function cleanAddress(lines) {
    return lines.map(function (l) { return l.trim(); })
      .filter(function (l) { return l && ['ALAMAT POS', 'ALAMAT PREMIS', 'ALAMAT PREMIS:'].indexOf(l.toUpperCase()) === -1; })
      .join(', ');
  }

  var STATES = [
    [/W\.?\s*P\.?\s*KUALA\s*LUMPUR|W\.?\s*PERSEKUTUAN\s*\(?\s*KL\s*\)?|WILAYAH\s*PERSEKUTUAN\s*KUALA\s*LUMPUR|KUALA\s*LUMPUR/, 'W.P. KUALA LUMPUR'],
    [/PUTRAJAYA/, 'W.P. PUTRAJAYA'], [/LABUAN/, 'W.P. LABUAN'],
    [/NEGERI\s*SEMBILAN/, 'NEGERI SEMBILAN'], [/PULAU\s*PINANG|PENANG/, 'PULAU PINANG'],
    [/SELANGOR/, 'SELANGOR'], [/PERAK/, 'PERAK'], [/JOHOR/, 'JOHOR'], [/KEDAH/, 'KEDAH'],
    [/KELANTAN/, 'KELANTAN'], [/TERENGGANU/, 'TERENGGANU'], [/PAHANG/, 'PAHANG'],
    [/MELAKA|MALACCA/, 'MELAKA'], [/PERLIS/, 'PERLIS'], [/SABAH/, 'SABAH'], [/SARAWAK/, 'SARAWAK']
  ];

  function location(address) {
    if (!address) return { location: null, postcode: null, state: null };
    var pcs = address.match(/\b\d{5}\b/g);
    var tail = address.toUpperCase().slice(-60), state = null;
    for (var i = 0; i < STATES.length; i++) {
      if (new RegExp('\\b(?:' + STATES[i][0].source + ')\\b').test(tail)) { state = STATES[i][1]; break; }
    }
    return { location: address, postcode: pcs ? pcs[pcs.length - 1] : null, state: state };
  }

  function finish(row, checks, required) {
    var missing = (required || REQUIRED).filter(function (f) { return row[f] === null || row[f] === undefined || row[f] === ''; });
    var failed = checks.filter(function (c) { return !c.ok; }).length;
    var score = 1 - 0.25 * missing.length - 0.30 * failed;
    row.missing_fields = missing;
    row.checks = checks;
    row.confidence = Math.round(Math.max(0, Math.min(1, score)) * 100) / 100;
    return row;
  }

  function classify(text) {
    var t = text.toUpperCase(), sq = t.replace(/\s+/g, '');   // squashed: IWK labels can be letter-spaced
    if (t.indexOf('TENAGA NASIONAL') > -1 || t.indexOf('BIL ELEKTRIK') > -1) return 'TNB_ELECTRICITY';
    if (sq.indexOf('INDAHWATER') > -1 || sq.indexOf('PERKHIDMATANPEMBETUNGAN') > -1) return 'SEWERAGE_IWK';
    if (t.indexOf('AIR SELANGOR') > -1 || t.indexOf('BIL AIR') > -1) return 'WATER_AIR_SELANGOR';
    if (sq.indexOf('TIPPINGSLIP') > -1 || sq.indexOf('DAILYWEIGHTRECORD') > -1) return 'WASTE_CONTRACTOR';
    if (sq.indexOf('GREENWASTE') > -1 && sq.indexOf('SOLIDWASTE') > -1) return 'WASTE_LOG';
    return 'UNKNOWN';
  }

  // ---------------------------------------------------------------- helpers for IWK and waste records

  var MONEY_SP = '-?\\s*[\\d,]+\\.\\d{2}';           // IWK sometimes prints "- 144.02"
  var DMY = '\\d{1,2}[./]\\d{1,2}[./]\\d{4}';        // 5/8/2026, 02.4.2026, 11/03/2026
  var NUMBER = /^\d[\d,]*(?:\.\d+)?$/;
  var MONTHS = { JAN: 1, JANUARI: 1, JANUARY: 1, FEB: 2, FEBRUARI: 2, FEBRUARY: 2, MAC: 3, MAR: 3, MARCH: 3,
    APR: 4, APRIL: 4, MEI: 5, MAY: 5, JUN: 6, JUNE: 6, JUL: 7, JULAI: 7, JULY: 7, OGOS: 8, OGO: 8, AUG: 8, AUGUST: 8,
    SEP: 9, SEPT: 9, SEPTEMBER: 9, OKT: 10, OCT: 10, OKTOBER: 10, OCTOBER: 10, NOV: 11, NOVEMBER: 11,
    DIS: 12, DEC: 12, DISEMBER: 12, DECEMBER: 12 };
  var WASTE_REQUIRED = ['period_start', 'period_end', 'quantity'];   // no account or RM amount on waste records

  /** Regex source for a label that tolerates stray spaces inside words ("Te mpoh"). */
  function sp(label) {
    return label.replace(/\s+/g, '').split('').map(function (c) { return c.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); }).join('\\s*');
  }
  function moneySp(s) { return s ? num(s.replace(/\s+/g, '')) : null; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dmyIso(d) {
    var m = /^\s*(\d{1,2})[./](\d{1,2})[./](\d{4})\s*$/.exec(d || '');
    if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > 31) return null;
    return m[3] + '-' + pad2(+m[2]) + '-' + pad2(+m[1]);
  }
  function monthBounds(y, mo) { return [y + '-' + pad2(mo) + '-01', y + '-' + pad2(mo) + '-' + pad2(new Date(y, mo, 0).getDate())]; }
  /** A monthly record covers its calendar month; records spanning months use first..last date. */
  function periodFromDates(dates) {
    dates = dates.filter(Boolean).sort();
    if (!dates.length) return [null, null];
    if (dates[0].slice(0, 7) === dates[dates.length - 1].slice(0, 7)) return monthBounds(+dates[0].slice(0, 4), +dates[0].slice(5, 7));
    return [dates[0], dates[dates.length - 1]];
  }
  function round3(x) { return Math.round(x * 1000) / 1000; }
  function g(x) { return String(round3(x)); }

  /** Span {x0, x1, top} of a (multi-word) label printed on one line, case-insensitive. */
  function findSpan(page, label) {
    var parts = label.toUpperCase().split(' ');
    for (var i = 0; i < page.lines.length; i++) {
      var ws = page.lines[i].words;
      for (var j = 0; j + parts.length <= ws.length; j++) {
        var ok = true;
        for (var k = 0; k < parts.length; k++) if (ws[j + k].text.toUpperCase() !== parts[k]) { ok = false; break; }
        if (ok) return { x0: ws[j].x0, x1: ws[j + parts.length - 1].x1, top: ws[j].top };
      }
    }
    return null;
  }

  /** Finds the header span of each column; returns {key: span} for those found. */
  function findColumns(page, labels) {
    var cols = {};
    Object.keys(labels).forEach(function (k) { var s = findSpan(page, labels[k]); if (s) cols[k] = s; });
    return cols;
  }

  /**
   * Table column of a number: the header it overlaps most, else the header with the nearest centre.
   * Empty cells leave no trace in the text ("1 1/4/2026 300 230" does not say which column is blank); positions do.
   */
  function columnFor(w, cols) {
    var best = null, bestOv = 0, keys = Object.keys(cols);
    keys.forEach(function (k) {
      var ov = Math.min(cols[k].x1, w.x1) - Math.max(cols[k].x0, w.x0);
      if (ov > bestOv) { best = k; bestOv = ov; }
    });
    if (best || !keys.length) return best;
    var c = (w.x0 + w.x1) / 2;
    return keys.reduce(function (a, k) {
      return Math.abs((cols[k].x0 + cols[k].x1) / 2 - c) < Math.abs((cols[a].x0 + cols[a].x1) / 2 - c) ? k : a;
    });
  }
  function toNum(s) { return parseFloat(s.replace(/,/g, '')); }

  // ---------------------------------------------------------------- Indah Water (IWK) sewerage

  function parseIwk(pages) {
    var p1 = pages[0], t = pageText(p1), lines = p1.lines.map(function (l) { return l.text; });
    var tempoh = new RegExp(sp('Bil Untuk Tempoh') + '\\s*([A-Za-z]+)\\s+(\\d{4})', 'i').exec(t);
    var mo = tempoh ? MONTHS[tempoh[1].toUpperCase()] : null;
    var period = mo ? monthBounds(+tempoh[2], mo) : [null, null];
    function money(label, sep) {
      return moneySp(search(new RegExp('^' + sp(label) + (sep || '\\s*') + '(' + MONEY_SP + ')\\s*$', 'im'), t));
    }
    var caj = money('Caj Semasa'), semasa = money('Jumlah Semasa', '\\s*:\\s*');
    var baki = money('Baki Yang Perlu Dibayar'), jumlah = money('Jumlah Bil', '\\s*:\\s*');
    if (caj === null) caj = semasa;
    // "Caj Tetap RM 20.46 x 1 bulan x 1 Unit 20.46" / "Caj Penggunaan ... 79.00 m3 x 0.30 x 1 23.70": last amount
    var startRe = new RegExp('^(?:' + sp('Caj Tetap') + '|' + sp('Caj Penggunaan') + ')', 'i');
    var parts = [];
    lines.forEach(function (l) {
      var ms = l.match(new RegExp(MONEY_SP, 'g'));
      if (startRe.test(l) && ms) parts.push(moneySp(ms[ms.length - 1]));
    });

    // Usage bands: "Caj Penggunaan Air Melebihi 100m3-200m3 79.00 m3 x 0.30 x 1 23.70" -> volume in that band.
    // The fixed charge covers usage up to the lowest band, so usage = 100 + banded m3. Within the allowance
    // every band is 0 and the bill does not say how much was used (quantity stays empty -> review).
    var bandRe = new RegExp(sp('Melebihi') + '\\s*(\\d+)\\s*m3(?:\\s*-\\s*(\\d+)\\s*m3)?\\s+([\\d,]+\\.\\d{2})\\s*m3\\s*x\\s*' +
                            '([\\d.]+)\\s*x\\s*(\\d+)\\s+(' + MONEY_SP + ')', 'gi');
    var bands = [], bm;
    while ((bm = bandRe.exec(t))) {
      bands.push({ from: +bm[1], to: bm[2] ? +bm[2] : null, m3: num(bm[3]), rate: num(bm[4]), units: +bm[5], amount: moneySp(bm[6]) });
    }
    var billed = bands.reduce(function (s, b) { return s + b.m3; }, 0);
    var allowance = bands.length ? Math.min.apply(null, bands.map(function (b) { return b.from; })) : null;
    var usage = bands.length && billed > 0 ? allowance + billed : null;

    // Premises address: the lines just above "Ringkasan Caj", below the treatment-plant (Loji) line
    var premis = [], idx = -1;
    for (var i = 0; i < lines.length; i++) if (new RegExp('^' + sp('Ringkasan'), 'i').test(lines[i])) { idx = i; break; }
    for (var j = idx - 1; idx > 0 && j >= Math.max(0, idx - 3); j--) {
      if (/LOJI|RAWATAN|\d{2}-\d{7,8}$/i.test(lines[j])) break;
      premis.unshift(lines[j].trim());
    }

    var row = Object.assign({
      doc_type: 'SEWERAGE_IWK', data_type: 'SEWERAGE',
      account_no: search(new RegExp(sp('Nombor Akaun Pembetungan') + '\\s*(\\d{8,14})', 'i'), t),
      invoice_no: search(/No\.?\s*Bil\s+([A-Z]{1,4}\d{4,})/i, t),
      bill_date: iso(search(new RegExp(sp('Tarikh Bil') + '\\s*(\\d{2}/\\d{2}/\\d{4})', 'i'), t)),
      tariff: search(new RegExp(sp('Kategori Pelanggan') + '\\s*([A-Za-z]+)', 'i'), t),
      period_start: period[0], period_end: period[1],
      quantity: usage, unit: 'm3', amount_rm: caj,
      label: usage !== null ? allowance + ' m3 allowance + ' + g(billed) + ' m3 above it'
           : bands.length ? 'usage within the allowance - not printed on the bill' : null
    }, location(cleanAddress(premis) || null));

    var checks = [];
    if (bands.length) {
      var badBand = bands.filter(function (b) { return !close(b.m3 * b.rate * b.units, b.amount); });
      checks.push({ name: 'band m3 x rate = band charge', ok: !badBand.length,
                    detail: bands.map(function (b) { return g(b.m3) + ' x ' + g(b.rate) + ' = ' + b.amount.toFixed(2); }).join('; ') });
      var full = bands.every(function (b, i) { return i === bands.length - 1 || !(bands[i + 1].m3 > 0) || b.to === null || b.m3 === b.to - b.from; });
      checks.push({ name: 'lower bands full before higher ones', ok: full,
                    detail: bands.map(function (b) { return b.from + '+: ' + g(b.m3); }).join(', ') });
    }
    if (parts.length && caj !== null) {
      var sum = parts.reduce(function (s, x) { return s + x; }, 0);
      checks.push({ name: 'caj tetap + caj penggunaan = caj semasa', ok: close(sum, caj), detail: sum.toFixed(2) + ' vs ' + caj.toFixed(2) });
    }
    if (baki !== null && semasa !== null && jumlah !== null) {
      checks.push({ name: 'baki perlu dibayar + jumlah semasa = jumlah bil', ok: close(baki + semasa, jumlah),
                    detail: (baki + semasa).toFixed(2) + ' vs ' + jumlah.toFixed(2) });
    }
    return [finish(row, checks)];
  }

  // ---------------------------------------------------------------- waste: contractor trip summary + recycling sheet

  function parseRecycleSheet(page) {
    var cols = findColumns(page, { paper: 'PAPER', plastic: 'PLASTIC', can: 'CAN(g)' });
    if (!cols.can) { var can = findSpan(page, 'CAN'); if (can) cols.can = can; }   // later sheets print "CAN" without "(g)"
    var keys = Object.keys(cols);
    if (!keys.length) return null;
    var headerTop = Math.min.apply(null, keys.map(function (k) { return cols[k].top; }));
    var header = page.lines.filter(function (l) { return Math.abs(l.top - headerTop) <= 3; }).map(function (l) { return l.text; }).join(' ');
    // The sheet is in grams (Apr-26 header says "(g)"; later sheets dropped the unit but keep the same daily
    // values, a few hundred per day). Only an explicit "(kg)" header is read as kilograms.
    var toKg = /\(\s*kg\s*\)/i.test(header) ? 1 : 0.001;
    var right = findSpan(page, 'RECORDED'), limit = right ? right.x0 : page.width;
    var days = [], totals = null, dmy = new RegExp('^' + DMY + '$');
    page.lines.forEach(function (l) {
      if (l.top <= headerTop + 3) return;
      var ws = l.words, isTotal = ws[0].text.toUpperCase() === 'TOTAL';
      if (!isTotal && !(ws.length > 1 && /^\d+$/.test(ws[0].text) && dmy.test(ws[1].text))) return;
      var vals = {};
      ws.slice(isTotal ? 1 : 2).forEach(function (w) {
        if (w.x0 < limit && NUMBER.test(w.text)) { var c = columnFor(w, cols); vals[c] = (vals[c] || 0) + toNum(w.text); }
      });
      if (isTotal) totals = vals; else { vals.date = dmyIso(ws[1].text); days.push(vals); }
    });
    var sums = {};
    keys.forEach(function (k) { sums[k] = days.reduce(function (s, d) { return s + (d[k] || 0); }, 0); });
    return { columns: keys, toKg: toKg, days: days, sums: sums, totals: totals };
  }

  function parseWasteContractor(pages) {
    var lines1 = pages[0].lines.map(function (l) { return l.text; }), t1 = lines1.join('\n');
    var ref = search(/^Ref\s*:\s*(\S.*)$/im, t1);
    var toBlock = [];
    for (var i = 0; i < lines1.length; i++) {
      if (!/^To\s*:/i.test(lines1[i])) continue;
      for (var j = i + 1; j < Math.min(lines1.length, i + 6) && !/^(Attn|Ref\b)/i.test(lines1[j]); j++) toBlock.push(lines1[j]);
      break;
    }
    var base = Object.assign({
      doc_type: 'WASTE_CONTRACTOR', account_no: ref ? ref.replace(/\s+/g, '') : null, invoice_no: null,
      bill_date: dmyIso(search(new RegExp('^Date\\s*:\\s*(' + DMY + ')', 'im'), t1)), amount_rm: null, tariff: null
    }, location(cleanAddress(toBlock) || null));
    var rows = [];

    pages.forEach(function (page) {
      var t = pageText(page), sq = t.toUpperCase().replace(/\s+/g, '');
      if (sq.indexOf('TIPPINGSLIP') > -1) {
        // "02.4.2026 JERAM 02.4.2026 3317603 5.88 4.82 1.06 BPF6589"
        var re = new RegExp('^(' + DMY + ')\\s+(.+?)\\s+(' + DMY + ')\\s+(\\d+)\\s+(\\d+\\.\\d+)\\s+(\\d+\\.\\d+)\\s+(\\d+\\.\\d+)\\s+(\\S+)\\s*$', 'gm');
        var trips = [], m;
        while ((m = re.exec(t))) trips.push({ date: dmyIso(m[1]), slip: m[4], first: num(m[5]), second: num(m[6]), net: num(m[7]) });
        var tot = /TOTAL\s*SLIP\s+(\d+\.\d+)\s+(\d+\.\d+)\s+(\d+\.\d+)/i.exec(t);
        var totalNet = tot ? num(tot[3]) : null;
        var netSum = round3(trips.reduce(function (s, x) { return s + x.net; }, 0));
        var per = periodFromDates(trips.map(function (x) { return x.date; }));
        var checks = [];
        if (trips.length && totalNet !== null) {
          checks.push({ name: 'sum of trip N/W = total N/W', ok: close(netSum, totalNet, 0.006), detail: g(netSum) + ' vs ' + g(totalNet) + ' t' });
        }
        var bad = trips.filter(function (x) { return !close(x.first - x.second, x.net, 0.006); }).map(function (x) { return x.slip; });
        if (trips.length) {
          checks.push({ name: 'each slip 1st - 2nd weight = N/W', ok: !bad.length,
                        detail: (trips.length - bad.length) + '/' + trips.length + ' slips' + (bad.length ? ' (wrong: ' + bad.join(', ') + ')' : '') });
        }
        rows.push(finish(Object.assign({}, base, { data_type: 'WASTE_GENERAL', period_start: per[0], period_end: per[1],
          quantity: totalNet !== null ? totalNet : (trips.length ? netSum : null), unit: 'tonnes',
          label: 'Landfill, ' + trips.length + ' trips' }), checks, WASTE_REQUIRED));
      }
      if (sq.indexOf('DAILYWEIGHTRECORD') > -1) {
        var rc = parseRecycleSheet(page);
        if (!rc) return;
        var perCol = rc.totals || rc.sums, p = periodFromDates(rc.days.map(function (d) { return d.date; }));
        var total = rc.columns.reduce(function (s, k) { return s + (perCol[k] || 0); }, 0);
        var rchecks = [];
        if (rc.totals) {
          var wrong = rc.columns.filter(function (k) { return !close(rc.sums[k] || 0, rc.totals[k] || 0, 0.5); });
          rchecks.push({ name: 'daily weights add up to TOTAL WEIGHT', ok: !wrong.length,
                         detail: rc.columns.map(function (k) { return k + ' ' + g(rc.sums[k] || 0) + ' vs ' + g(rc.totals[k] || 0); }).join(', ') });
        }
        rows.push(finish(Object.assign({}, base, { data_type: 'WASTE_RECYCLABLE', period_start: p[0], period_end: p[1],
          quantity: round3(total * rc.toKg), unit: 'kg',
          label: rc.columns.map(function (k) { return k + ' ' + g((perCol[k] || 0) * rc.toKg); }).join(' + ') + ' kg' }), rchecks, WASTE_REQUIRED));
      }
    });

    // One monthly report: every record in it covers the same calendar month - the month most of its dates fall in.
    // Hand-typed dates have typos (30/8/2006, 10.8.2027) and trip rows do not always line up, so no single row decides.
    var all = [], dre = new RegExp(DMY, 'g'), dm;
    pages.forEach(function (page) { var t = pageText(page); while ((dm = dre.exec(t))) { var d = dmyIso(dm[0]); if (d) all.push(d); } });
    var month = commonMonth(all) || (base.bill_date ? base.bill_date.slice(0, 7) : null);
    if (month) {
      var odd = all.filter(function (d) { return d.slice(0, 7) !== month; });
      var bounds = monthBounds(+month.slice(0, 4), +month.slice(5, 7));
      rows.forEach(function (r) {
        r.period_start = bounds[0]; r.period_end = bounds[1];
        r.checks.push({ name: 'dates in the record fall in ' + month, ok: odd.length * 2 < all.length,
                        detail: (all.length - odd.length) + '/' + all.length + ' dates' + (odd.length ? '; ignored as typos: ' + odd.join(', ') : '') });
        finish(r, r.checks, WASTE_REQUIRED);
      });
    }
    return rows;
  }

  /** "YYYY-MM" that most of the ISO dates share, or null. */
  function commonMonth(dates) {
    var n = {}, best = null;
    dates.forEach(function (d) { var m = d.slice(0, 7); n[m] = (n[m] || 0) + 1; if (!best || n[m] > n[best]) best = m; });
    return best;
  }

  // ---------------------------------------------------------------- waste: the site's own waste log

  var WASTE_LOG_COLUMNS = { landfill: 'Solid Waste (Kg)', green: 'Landscaping', plastic: '(Plastic)', metal: '(Metal)', paper: '(Paper/Cardboard)' };

  function parseWasteLog(pages) {
    var entries = [], found = {}, dmy = new RegExp('^' + DMY + '$');
    pages.forEach(function (page) {
      var cols = findColumns(page, WASTE_LOG_COLUMNS);
      if (!Object.keys(cols).length) return;
      Object.keys(cols).forEach(function (k) { found[k] = true; });
      var photo = findSpan(page, 'Photo'), limit = photo ? photo.x0 : page.width;   // right of here: links / notes
      page.lines.forEach(function (l) {
        if (!dmy.test(l.words[0].text)) return;
        var e = { date: dmyIso(l.words[0].text) };
        l.words.slice(1).forEach(function (w) {
          if (w.x0 < limit && NUMBER.test(w.text)) { var c = columnFor(w, cols); e[c] = (e[c] || 0) + toNum(w.text); }
        });
        entries.push(e);
      });
    });
    var missing = Object.keys(WASTE_LOG_COLUMNS).filter(function (k) { return !found[k]; });
    var per = periodFromDates(entries.map(function (e) { return e.date; }));
    var base = Object.assign({ doc_type: 'WASTE_LOG', account_no: null, invoice_no: null, bill_date: null, amount_rm: null,
      tariff: null, period_start: per[0], period_end: per[1] }, location(null));
    var check = function () {
      return [{ name: 'all table columns found', ok: !missing.length, detail: missing.length ? 'missing: ' + missing.join(', ') : '5/5' }];
    };
    var rows = [];
    [['WASTE_GENERAL', ['landfill']], ['WASTE_GREEN', ['green']], ['WASTE_RECYCLABLE', ['plastic', 'metal', 'paper']]].forEach(function (s) {
      var used = entries.filter(function (e) { return s[1].some(function (k) { return k in e; }); });
      if (!used.length) return;
      var qty = round3(entries.reduce(function (sum, e) { return sum + s[1].reduce(function (a, k) { return a + (e[k] || 0); }, 0); }, 0));
      rows.push(finish(Object.assign({}, base, { data_type: s[0], quantity: qty, unit: 'kg', label: used.length + ' entries' }), check(), WASTE_REQUIRED));
    });
    if (!rows.length) rows.push(finish(Object.assign({}, base, { data_type: 'WASTE_GENERAL', quantity: null, unit: 'kg' }), check(), WASTE_REQUIRED));
    return rows;
  }

  // ---------------------------------------------------------------- TNB electricity

  function parseTnb(pages) {
    var p1 = pages[0], p2 = pages[1] || pages[0];
    var t1 = pageText(p1), t2 = pageText(p2);

    // Page 1 header boxes: value printed under each label
    var account = valueBelow(p1, 'NO. AKAUN');
    var invoice = valueBelow(p1, 'NO. INVOIS');
    var billDate = valueBelow(p1, 'TARIKH BIL');
    var tariff = valueBelow(p1, 'TARIF');
    var period = /(\d{2}\.\d{2}\.\d{4})\s*-\s*(\d{2}\.\d{2}\.\d{4})/.exec(t1);

    // Summary: "Jumlah Bil Anda (RM)" then the total; then a row of exactly three amounts:
    // Baki Terdahulu | Caj Semasa | Pelarasan Penggenapan
    var after = t1.split('Jumlah Bil Anda').slice(1).join('Jumlah Bil Anda');
    var total = num(search(new RegExp('(' + MONEY + ')'), after));
    var baki = null, cajBox = null, pelarasan = null;
    after.split('\n').some(function (line) {
      var nums = line.match(new RegExp(MONEY, 'g'));
      if (nums && nums.length === 3 && /^[\d,.\s-]+$/.test(line.trim())) {
        baki = num(nums[0]); cajBox = num(nums[1]); pelarasan = num(nums[2]);
        return true;
      }
      return false;
    });

    // Page 2 detail
    var caj = num(search(new RegExp('^Caj\\s*Semasa\\s*RM\\s*(' + MONEY + ')', 'im'), t2));
    if (caj === null) caj = cajBox;
    var kwh = num(search(/Jumlah\s*Penggunaan\s*Anda\s*kWh\D*?([\d,]+\.\d{2}|\d+(?:\.\d+)?)/i, t2) ||
                  search(/Jumlah\s*Penggunaan\s*Anda\s*\(\s*([\d,]+(?:\.\d+)?)\s*kWh\s*\)/i, t2));
    var meters = [], re = /^M\s+(\S+)\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s+kWh\b/gm, m;
    while ((m = re.exec(t2))) meters.push({ meter: m[1], previous: num(m[2]), current: num(m[3]), usage: num(m[4]) });

    var premis = cleanAddress(blockBelow(p2, 'ALAMAT PREMIS', 175));
    var pos = cleanAddress(blockBelow(p1, 'ALAMAT POS', 175, 16, -1, 200));

    var row = Object.assign({
      doc_type: 'TNB_ELECTRICITY', data_type: 'ELECTRICITY',
      account_no: account, invoice_no: invoice, bill_date: iso(billDate), tariff: tariff,
      period_start: period ? iso(period[1]) : null, period_end: period ? iso(period[2]) : null,
      quantity: kwh, unit: 'kWh', amount_rm: caj
    }, location(premis || pos || null));

    var checks = [];
    if (baki !== null && cajBox !== null && pelarasan !== null && total !== null) {
      var sum = baki + cajBox + pelarasan;
      checks.push({ name: 'baki + caj semasa + pelarasan = jumlah bil', ok: close(sum, total),
                    detail: sum.toFixed(2) + ' vs ' + total.toFixed(2) });
    }
    if (meters.length && kwh !== null) {
      var diff = meters.reduce(function (s, x) { return s + (x.current - x.previous); }, 0);
      checks.push({ name: 'meter current - previous = kWh billed', ok: close(diff, kwh, 0.5), detail: diff + ' vs ' + kwh });
    }
    return finish(row, checks);
  }

  // ---------------------------------------------------------------- Air Selangor water

  function parseWater(pages) {
    var p1 = pages[0], t = pageText(p1);
    var meter = /^\S+\s+(\d{2}\/\d{2}\/\d{4})\s+(\d+)\s+([\d,]+)\s+[A-Z]\s+([\d,.]+)\s*\n(\d{2}\/\d{2}\/\d{4})\s+([\d,]+)\s+[A-Z]\b/m.exec(t);
    var premis = cleanAddress(blockBelow(p1, 'ALAMAT PREMIS:', 230, 16, p1.width / 2));
    var m3 = num(search(/Jumlah\s*penggunaan\s*yang\s*dibilkan\s*(\d[\d,]*(?:\.\d+)?)/i, t));
    var bilSemasa = num(search(new RegExp('Bil\\s*Semasa[^\\n]*RM\\s*(' + MONEY + ')', 'i'), t));
    var jumlah = num(search(new RegExp('Jumlah\\s*Perlu\\s*Dibayar\\s*RM\\s*(' + MONEY + ')', 'i'), t));
    var bakiBelum = num(search(new RegExp('Baki\\s*Belum\\s*Dijelaskan\\s*RM\\s*(' + MONEY + ')', 'i'), t));

    var row = Object.assign({
      doc_type: 'WATER_AIR_SELANGOR', data_type: 'WATER',
      account_no: search(/No\.\s*Akaun\s*:\s*([\dXx]{6,14})/i, t),
      invoice_no: search(/No\.\s*Invois\s*:\s*(\d{6,14})/i, t),
      bill_date: iso(search(/Tarikh\s*:\s*(\d{2}\/\d{2}\/\d{4})/i, t)),
      tariff: search(/Kategori\s*:\s*([A-Za-z]+)/i, t),
      period_start: meter ? iso(meter[5]) : null, period_end: meter ? iso(meter[1]) : null,
      quantity: m3, unit: 'm3', amount_rm: bilSemasa
    }, location(premis || null));

    var checks = [];
    if (meter && m3 !== null) {
      var prev = num(meter[6]), diff = num(meter[3]) - prev;
      // A meter that passes its last reading starts again from 0 (9,678 -> 228 on a 4-digit meter = 550 m3).
      var rolled = diff < 0;
      if (rolled) diff += Math.pow(10, String(Math.floor(prev)).length);
      checks.push({ name: 'meter current - previous = m3 billed', ok: close(diff, m3, 0.5),
                    detail: diff + ' vs ' + m3 + (rolled ? ' (meter went past ' + (Math.pow(10, String(Math.floor(prev)).length) - 1) + ' and restarted)' : '') });
    }
    if (bakiBelum !== null && bilSemasa !== null && jumlah !== null) {
      var sum = bakiBelum + bilSemasa;
      checks.push({ name: 'baki belum dijelaskan + bil semasa = jumlah perlu dibayar', ok: close(sum, jumlah),
                    detail: sum.toFixed(2) + ' vs ' + jumlah.toFixed(2) });
    }
    return finish(row, checks);
  }

  // ---------------------------------------------------------------- entry points

  /**
   * Parses already-read pages. Always returns one result object (data_type 'TBC' when unreadable): the first
   * Ledger row, with `rows` holding every row the document gives (waste records can hold several streams,
   * e.g. landfill + recyclables). Each row is a complete result on its own.
   */
  function parsePages(pages) {
    var text = pages.map(pageText).join('\n');
    var hasText = text.trim().length > 0;
    var docType = hasText ? classify(text) : 'UNKNOWN';
    var rows;
    if (docType === 'TNB_ELECTRICITY') rows = [parseTnb(pages)];
    else if (docType === 'WATER_AIR_SELANGOR') rows = [parseWater(pages)];
    else if (docType === 'SEWERAGE_IWK') rows = parseIwk(pages);
    else if (docType === 'WASTE_CONTRACTOR') rows = parseWasteContractor(pages);
    else if (docType === 'WASTE_LOG') rows = parseWasteLog(pages);
    if (!rows || !rows.length) {
      rows = [finish(Object.assign({ doc_type: 'UNKNOWN', data_type: 'TBC', account_no: null, invoice_no: null,
        bill_date: null, period_start: null, period_end: null, quantity: null, unit: null, amount_rm: null,
        tariff: null }, location(null)), [])];
    }
    rows.forEach(function (r) { r.has_text = hasText; });
    var first = Object.assign({}, rows[0]);
    first.rows = rows;
    return first;
  }

  /** Reads and parses a PDF. data: Uint8Array of the file. */
  async function parsePdf(pdfjsLib, data) {
    return parsePages(await readPdf(pdfjsLib, data));
  }

  root.BillParser = { parsePdf: parsePdf, parsePages: parsePages, readPdf: readPdf, pageText: pageText };
})(typeof window !== 'undefined' ? window : globalThis);
