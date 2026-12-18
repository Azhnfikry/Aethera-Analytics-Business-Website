// Fictional demo company (from the dummy SEDG v2 supplier questionnaire): Contoh Plastik Sdn Bhd, FY2025.
// The ERP export with its energy, water and donation lines is public/demo/Contoh Plastik - ERP export FY2025.csv.
export const DEMO_CSV = '/demo/Contoh Plastik - ERP export FY2025.csv';
export const DEMO_COMPANY = { name: 'Contoh Plastik Sdn Bhd (fictional)', year: '2025', sector: 'Plastic food packaging (PP and PET trays)', region: 'peninsular', employees: '85' };
export const DEMO_ESG = {
  ssm_no: '201501012345', products: 'Plastic food packaging (PP and PET trays)', sites: '1 factory, Shah Alam, Selangor', hq_location: 'Shah Alam, Selangor',
  male: '51', female: '34', age_u30: '31', age_30_50: '42', age_o50: '12',
  below_min_wage: '0', min_wage_rate: '1700', training_hours: '1360', leavers: '11', hs_trained: '78', abc_trained: '85',
  passports_kept: 'yes', recruitment_fees: 'no',
  fatalities: '0', injuries: '2', child_labour: '0', forced_labour: '0',
  directors: '3', female_directors: '1', code_of_conduct: 'yes', anti_corruption: 'yes', whistleblowing: 'yes', health_safety: 'yes', other_policies: '',
  audit_year: '2024', corruption: '0', privacy_complaints: '0',
  refrigerants: [{ gas: 'R32', kg: '6' }], solar_generated_kwh: '0', solar_exported_kwh: '0', water_other_m3: '0',
  waste_diverted_t: '96', waste_disposed_t: '34', sched_waste_t: '2.4', waste_estimated: 'yes',
  waste_method: 'General waste estimated from bin collections x bin volume x density',
  materials: [{ name: 'PP resin', tonnes: '820', recycled_t: '' }, { name: 'PET resin', tonnes: '410', recycled_t: '125' }, { name: 'Cardboard cartons', tonnes: '95', recycled_t: '' }],
  reductions: 'LED retrofit in production hall; about 45,000 kWh a year saved (estimated)', scope3: 'No', output_tonnes: '',
  submitter: 'Nur Aisyah Rahman, Finance Manager (fictional)'
};
