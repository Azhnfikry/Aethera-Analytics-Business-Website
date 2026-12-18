// Emission factors - same sources as the Aethera website's Free SME Tool (src/sme/factors.ts). kg CO2e per unit.

// Energy Commission Malaysia, Grid Emission Factor (GEF) 2022-2024 (Provisional), published 23 Feb 2026 - 2024 values.
export const GRID = {
  peninsular: { label: 'Peninsular Malaysia (incl. Johor)', kgPerKwh: 0.74 },
  sabah: { label: 'Sabah', kgPerKwh: 0.539 },
  sarawak: { label: 'Sarawak', kgPerKwh: 0.199 },
};
export const GRID_SOURCE = 'Energy Commission Malaysia, Grid Emission Factor (GEF) in Malaysia 2022-2024 (Provisional), 2024 values';

// IPCC 2006 Vol. 2 Tier 1 defaults, AR5 GWPs (CH4 28, N2O 265).
const perTJ = (co2, ch4, n2o) => co2 + ch4 * 28 + n2o * 265;
const tjPerLitre = (ncv, density) => (ncv * density) / 1e6;
export const GWP = { ch4: 28, n2o: 265 };
/** IPCC per-TJ factors x TJ per unit -> kg of each gas per unit, and the combined kg CO2e per unit. */
const fuel = (co2, ch4, n2o, tj) => ({ gas: { co2: co2 * tj, ch4: ch4 * tj, n2o: n2o * tj }, kgPerUnit: perTJ(co2, ch4, n2o) * tj, mjPerUnit: tj * 1e6 });
export const FUEL_SOURCE = 'IPCC 2006 Guidelines Vol. 2 (Energy), Tier 1 defaults; GWPs from IPCC AR5';

/**
 * Categories. scope 1/2 are counted; 0 = tracked for the audit pack but not counted in CO2e.
 * `folder` is where the receipts go in the audit pack.
 */
export const CATEGORIES = {
  electricity: { label: 'Electricity', unit: 'kWh', scope: 2, folder: 'Scope 2 - Electricity', mjPerUnit: 3.6 },
  diesel_stationary: { label: 'Diesel - generators & equipment', unit: 'litres', scope: 1, folder: 'Scope 1 - Fuel/Diesel (generators & equipment)',
    ...fuel(74100, 3, 0.6, tjPerLitre(43.0, 0.84)) },
  diesel_vehicles: { label: 'Diesel - company vehicles', unit: 'litres', scope: 1, folder: 'Scope 1 - Fuel/Diesel (vehicles)',
    ...fuel(74100, 3.9, 3.9, tjPerLitre(43.0, 0.84)) },
  petrol_vehicles: { label: 'Petrol - company vehicles', unit: 'litres', scope: 1, folder: 'Scope 1 - Fuel/Petrol (vehicles)',
    ...fuel(69300, 33, 3.2, tjPerLitre(44.3, 0.74)) },
  lpg: { label: 'LPG', unit: 'kg', scope: 1, folder: 'Scope 1 - Fuel/LPG', ...fuel(63100, 5, 0.1, 47.3 / 1e6) },
  fuel_oil: { label: 'Fuel oil (residual)', unit: 'litres', scope: 1, folder: 'Scope 1 - Fuel/Fuel oil',
    ...fuel(77400, 3, 0.6, tjPerLitre(40.4, 0.94)) },
  natural_gas: { label: 'Natural gas (piped)', unit: 'MMBtu', scope: 1, folder: 'Scope 1 - Fuel/Natural gas',
    ...fuel(56100, 1, 0.1, 1.055056 / 1000) },
  water: { label: 'Water', unit: 'm3', scope: 0, folder: 'Not counted - Water' },
  waste: { label: 'Waste', unit: 'kg', scope: 0, folder: 'Not counted - Waste' },
  donation: { label: 'Donation / community investment', unit: 'RM', scope: 0, folder: 'ESG - Community investment' },
  other: { label: 'Other / not relevant', unit: '', scope: 0, folder: 'Not counted - Other' },
};

/** kg CO2e for one record (0 when not counted or missing quantity). */
export function kgCO2e(rec, region) {
  const c = CATEGORIES[rec.category];
  const q = Number(rec.quantity) || 0;
  if (!c || !c.scope || q <= 0) return 0;
  if (rec.category === 'electricity') return q * GRID[region || 'peninsular'].kgPerKwh;
  return q * c.kgPerUnit;
}

export const factorRows = region => Object.entries(CATEGORIES).filter(([, c]) => c.scope).map(([id, c]) => ({
  id, label: c.label, scope: c.scope, unit: c.unit,
  kgPerUnit: id === 'electricity' ? GRID[region].kgPerKwh : c.kgPerUnit,
  source: id === 'electricity' ? GRID_SOURCE + ' - ' + GRID[region].label : FUEL_SOURCE
}));

/** Factor used for a category (kg CO2e per unit). */
export const factorOf = (cat, region) => cat === 'electricity' ? GRID[region || 'peninsular'].kgPerKwh : (CATEGORIES[cat].kgPerUnit || 0);
export const SOURCE_OF = (cat, region) => cat === 'electricity' ? GRID_SOURCE + ' - ' + GRID[region || 'peninsular'].label : FUEL_SOURCE;

/** Net calorific values used for energy (SEDG E2.1): IPCC 2006 defaults, same as the emission factors above. */
export const NCV_SOURCE = 'IPCC 2006 Guidelines Vol. 2 net calorific values (diesel 43.0 MJ/kg, petrol 44.3, LPG 47.3, residual fuel oil 40.4; densities 0.84 / 0.74 / 0.94 kg/L); electricity 3.6 MJ/kWh';

/** Refrigerant GWPs, IPCC AR5 (100-year). Blends from their components. R22 is a Montreal Protocol gas: shown separately, not in Scope 1. */
export const REFRIGERANTS = {
  R32: { gwp: 677, label: 'R32 (HFC-32)' },
  R410A: { gwp: 1924, label: 'R410A (50% R32 / 50% R125)' },
  R134a: { gwp: 1300, label: 'R134a (HFC-134a)' },
  R404A: { gwp: 3943, label: 'R404A (44% R125 / 52% R143a / 4% R134a)' },
  R407C: { gwp: 1624, label: 'R407C (23% R32 / 25% R125 / 52% R134a)' },
  R22: { gwp: 1760, label: 'R22 (HCFC-22) - Montreal Protocol gas', montreal: true },
  unknown: { gwp: null, label: 'Not known' }
};
export const REFRIGERANT_SOURCE = 'IPCC Fifth Assessment Report (AR5), 100-year GWPs; blends calculated from their components';
