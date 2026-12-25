/** What the invented pharmacy of practice mode sells. */

/** Which supplier brings it. */
export type SupplierNo = 0 | 1 | 2;

export interface PracticeProduct {
  name: string;
  generic: string;
  category: keyof typeof CATEGORIES;
  units: [pack: string, small?: string, smallInPack?: number];
  cost: number;
  price: number;
  /** Packs on the first invoice. */
  packs: number;
  supplier: SupplierNo;
  /** Months until it expires. */
  months: number;
  /** How it is special: a good example for something that happens in every pharmacy. */
  is?: 'sold out' | 'low' | 'expired' | 'expires soon';
}

export const CATEGORIES = {
  pain: { en: 'Pain and fever', ar: 'مسكنات وخافض حرارة' },
  antibiotics: { en: 'Antibiotics', ar: 'مضادات حيوية' },
  stomach: { en: 'Stomach', ar: 'المعدة والهضم' },
  cough: { en: 'Cough and allergy', ar: 'السعال والحساسية' },
  heart: { en: 'Blood pressure and heart', ar: 'الضغط والقلب' },
  sugar: { en: 'Diabetes', ar: 'السكري' },
  vitamins: { en: 'Vitamins', ar: 'فيتامينات' },
  skin: { en: 'Skin and eyes', ar: 'الجلد والعيون' },
  supplies: { en: 'Supplies', ar: 'مستلزمات' },
} as const;

type Row = [
  name: string, generic: string, category: PracticeProduct['category'], units: PracticeProduct['units'],
  cost: number, price: number, packs: number, supplier: SupplierNo, months: number, is?: PracticeProduct['is'],
];

const ROWS: Row[] = [
  ['Panadol 500mg', 'Paracetamol', 'pain', ['Box', 'Strip', 10], 8000, 10000, 60, 0, 22],
  ['Panadol Extra', 'Paracetamol + Caffeine', 'pain', ['Box', 'Strip', 6], 6600, 8400, 40, 0, 17],
  ['Brufen 400mg', 'Ibuprofen', 'pain', ['Box', 'Strip', 3], 4500, 6000, 40, 1, 14],
  ['Voltaren 50mg', 'Diclofenac', 'pain', ['Box', 'Strip', 2], 5200, 7000, 30, 1, 20],
  ['Voltaren Gel 50g', 'Diclofenac', 'pain', ['Tube'], 4800, 6500, 20, 1, 9],
  ['Aspirin 100mg', 'Acetylsalicylic acid', 'heart', ['Box', 'Strip', 3], 2700, 3600, 40, 0, 25],
  ['Paracetamol Syrup 100ml', 'Paracetamol', 'pain', ['Bottle'], 2200, 3000, 35, 0, 11],
  ['Paracetamol 125mg Suppositories', 'Paracetamol', 'pain', ['Box', 'Strip', 2], 2400, 3200, 20, 0, 1, 'expires soon'],
  ['Augmentin 1g', 'Amoxicillin + Clavulanic acid', 'antibiotics', ['Box', 'Strip', 2], 15000, 19000, 30, 1, 13],
  ['Augmentin 457mg Syrup', 'Amoxicillin + Clavulanic acid', 'antibiotics', ['Bottle'], 11500, 14500, 18, 1, 8],
  ['Amoxil 500mg', 'Amoxicillin', 'antibiotics', ['Box', 'Strip', 2], 5000, 6600, 40, 1, 16],
  ['Amoxicillin 250mg Syrup', 'Amoxicillin', 'antibiotics', ['Bottle'], 3200, 4300, 25, 1, 10],
  ['Zithromax 500mg', 'Azithromycin', 'antibiotics', ['Box', 'Tablet', 3], 9000, 12000, 25, 1, 19],
  ['Ciprofloxacin 500mg', 'Ciprofloxacin', 'antibiotics', ['Box', 'Strip', 1], 4200, 5600, 25, 1, 0, 'expired'],
  ['Flagyl 500mg', 'Metronidazole', 'antibiotics', ['Box', 'Strip', 2], 3600, 4800, 35, 1, 21],
  ['Ceftriaxone 1g', 'Ceftriaxone', 'antibiotics', ['Vial'], 3000, 4000, 40, 1, 18],
  ['Nexium 40mg', 'Esomeprazole', 'stomach', ['Box', 'Strip', 2], 13000, 16600, 20, 0, 15],
  ['Omeprazole 20mg', 'Omeprazole', 'stomach', ['Box', 'Strip', 2], 4400, 6000, 35, 0, 12],
  ['Buscopan 10mg', 'Hyoscine butylbromide', 'stomach', ['Box', 'Strip', 2], 4200, 5600, 25, 0, 23],
  ['Imodium 2mg', 'Loperamide', 'stomach', ['Box', 'Strip', 1], 3000, 4000, 3, 0, 14, 'sold out'],
  ['Maalox Suspension 180ml', 'Aluminium + Magnesium hydroxide', 'stomach', ['Bottle'], 4500, 6000, 18, 0, 7],
  ['Motilium 10mg', 'Domperidone', 'stomach', ['Box', 'Strip', 3], 6000, 7800, 20, 0, 16],
  ['Oral Rehydration Salts', 'ORS', 'stomach', ['Box', 'Sachet', 20], 6000, 8000, 15, 2, 24],
  ['Zyrtec 10mg', 'Cetirizine', 'cough', ['Box', 'Strip', 1], 3300, 4500, 30, 0, 18],
  ['Claritine 10mg', 'Loratadine', 'cough', ['Box', 'Strip', 1], 3600, 4800, 25, 0, 0, 'expires soon'],
  ['Actifed Syrup 100ml', 'Triprolidine + Pseudoephedrine', 'cough', ['Bottle'], 3800, 5000, 20, 0, 9],
  ['Bisolvon Syrup 125ml', 'Bromhexine', 'cough', ['Bottle'], 4000, 5300, 20, 0, 13],
  ['Ventolin Inhaler', 'Salbutamol', 'cough', ['Piece'], 7000, 9000, 18, 1, 17],
  ['Strepsils Honey & Lemon', 'Dichlorobenzyl alcohol', 'cough', ['Box', 'Strip', 2], 3600, 4800, 25, 2, 20],
  ['Amlodipine 5mg', 'Amlodipine', 'heart', ['Box', 'Strip', 3], 3900, 5400, 40, 1, 22],
  ['Concor 5mg', 'Bisoprolol', 'heart', ['Box', 'Strip', 3], 9000, 11700, 20, 1, 15],
  ['Atenolol 50mg', 'Atenolol', 'heart', ['Box', 'Strip', 2], 2800, 3800, 25, 1, 11],
  ['Lipitor 20mg', 'Atorvastatin', 'heart', ['Box', 'Strip', 3], 12000, 15600, 18, 1, 19],
  ['Captopril 25mg', 'Captopril', 'heart', ['Box', 'Strip', 2], 2400, 3200, 30, 1, 1, 'expires soon'],
  ['Glucophage 500mg', 'Metformin', 'sugar', ['Box', 'Strip', 5], 6000, 8000, 40, 0, 21],
  ['Amaryl 2mg', 'Glimepiride', 'sugar', ['Box', 'Strip', 2], 7000, 9200, 20, 0, 16],
  ['Mixtard 30 Insulin', 'Insulin', 'sugar', ['Vial'], 9500, 12000, 4, 0, 6, 'low'],
  ['Sugar Test Strips', 'Test strips', 'sugar', ['Box'], 14000, 18000, 15, 2, 14],
  ['Vitamin C 1000mg', 'Ascorbic acid', 'vitamins', ['Tube'], 3500, 4800, 30, 2, 12],
  ['Neurobion', 'Vitamin B complex', 'vitamins', ['Box', 'Strip', 3], 6300, 8400, 25, 2, 18],
  ['Folic Acid 5mg', 'Folic acid', 'vitamins', ['Box', 'Strip', 3], 2100, 3000, 30, 2, 24],
  ['Feroglobin Capsules', 'Iron + Vitamins', 'vitamins', ['Box', 'Strip', 3], 9000, 11700, 15, 2, 10],
  ['Vitamin D3 50000 IU', 'Cholecalciferol', 'vitamins', ['Box', 'Strip', 2], 6000, 8000, 3, 2, 17, 'sold out'],
  ['Fucidin Cream 15g', 'Fusidic acid', 'skin', ['Tube'], 5000, 6700, 20, 1, 13],
  ['Betadine Solution 120ml', 'Povidone iodine', 'skin', ['Bottle'], 3800, 5000, 18, 2, 22],
  ['Tobrex Eye Drops', 'Tobramycin', 'skin', ['Bottle'], 5500, 7200, 15, 1, 8],
  ['Surgical Mask', '', 'supplies', ['Box', 'Piece', 50], 5000, 7500, 20, 2, 30],
  ['Syringe 5ml', '', 'supplies', ['Box', 'Piece', 100], 9000, 15000, 10, 2, 36],
  ['Plasters', '', 'supplies', ['Box', 'Piece', 100], 5000, 8000, 12, 2, 30],
  ['Cotton 100g', '', 'supplies', ['Bag'], 1800, 2500, 25, 2, 40],
];

export const PRODUCTS: PracticeProduct[] = ROWS.map(([name, generic, category, units, cost, price, packs, supplier, months, is]) =>
  ({ name, generic, category, units, cost, price, packs, supplier, months, is }));

/** A barcode for the shop's own use (they start with 2), which no real medicine has. */
export function practiceBarcode(index: number): string {
  const digits = `20000000${String(index + 1).padStart(4, '0')}`;
  const sum = [...digits].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0);
  return digits + String((10 - (sum % 10)) % 10);
}

/** People, suppliers and texts in the language of the screen. */
export const WORDS = {
  shop: { en: 'Practice pharmacy', ar: 'صيدلية التدريب' },
  footer: { en: 'Get well soon', ar: 'مع تمنياتنا بالشفاء العاجل' },
  cashier: { en: 'Amal', ar: 'أمل' },
  pharmacist: { en: 'Samir', ar: 'سمير' },
  admin: { en: 'Kamal', ar: 'كمال' },
  suppliers: [
    { en: 'Green Valley Medicines', ar: 'شركة الوادي الأخضر للأدوية' },
    { en: 'Two Rivers Pharma', ar: 'شركة النهرين الدوائية' },
    { en: 'Morning Star Supplies', ar: 'نجمة الصباح للمستلزمات' },
  ],
  power: { en: 'Electricity', ar: 'كهرباء' },
  bags: { en: 'Paper bags', ar: 'أكياس ورق' },
  taxi: { en: 'Transport of goods', ar: 'ترحيل بضاعة' },
  water: { en: 'Drinking water', ar: 'مياه شرب' },
  broken: { en: 'The bottle fell down', ar: 'سقطت القارورة' },
  wrong: { en: 'The doctor changed the medicine', ar: 'الطبيب غيّر الدواء' },
  bank: { en: 'To the bank', ar: 'إلى البنك' },
  missing: { en: 'One note was missing', ar: 'نقصت ورقة واحدة' },
  wanted: { en: 'Thermometer', ar: 'ميزان حرارة' },
} as const;
