// Measures how well `redact` hides personal data in invented English contracts. The README
// quotes these numbers. All names, numbers and addresses are made up.
//
// Every list of personal values was written before the first run. TRAIN is what the rules
// were written against. BLIND was kept aside by the author of the rules until the end.
// FOREIGN was written by somebody else, who had not read the rules:
//
//              before the rules    first look after
//   TRAIN      27 of 40            40 of 40
//   BLIND      15 of 23            23 of 23
//   FOREIGN    not measured        16 of 20
//
// What FOREIGN found is fixed too, so from now on these contracts only guard what was reached.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { redact, restore } from '../src/shared/redact.js';

const EN_TRAIN = [
  {
    name: 'en-train-1-lease',
    text: [
      'RESIDENTIAL LEASE AGREEMENT',
      'Between Chloe Henderson (SSN: 123-45-6789, passport AB1234567, email chloe.henderson@example.org) and Marcus Gallagher, born March 14, 1984, hereinafter the Landlord.',
      'Property address: 18 Oak Drive, Suite 200. Landlord mailing address: 900 Pine Way, Unit 4B.',
      'Monthly Rent is $1,800 payable to GB29 NWBK 6016 1331 9268 19 held by Northstar Holdings LLC.',
      'Contact phone: 512-555-0188 or (415) 555-0192. The Security Deposit is returned in the same Way after inspection.',
      'Residents must Drive safely in the garage and enjoy a Suite of building amenities.',
    ].join('\n'),
    pii: [
      'Chloe Henderson',
      '123-45-6789',
      'AB1234567',
      'chloe.henderson@example.org',
      'Marcus Gallagher',
      'March 14, 1984',
      '18 Oak Drive, Suite 200',
      '900 Pine Way, Unit 4B',
      'GB29 NWBK 6016 1331 9268 19',
      '512-555-0188',
      '(415) 555-0192',
    ],
    mustKeep: ['Northstar Holdings LLC', 'Monthly Rent', 'Security Deposit', 'same Way', 'Drive safely', 'Suite of building'],
  },
  {
    name: 'en-train-2-employment',
    text: [
      'EMPLOYMENT AGREEMENT',
      'This Agreement is entered into by and between Apex Cloud Systems Inc. and Priya Subramanian (hereinafter the Employee).',
      'Employee details: SSN 456-78-9012, Driver\'s license TX9048215, National ID: P88412093, email priya.subramanian@workmail.test, phone: 206-555-0144.',
      'Residential address: 742 Maple Terrace, Apt 12. Office location: 1400 Cedar Court.',
      'Emergency Contact: Derek Subramanian. Signed: Hannah Brooks.',
      'Disputes go to a Court of law. Annual Salary is $95,000. We Drive innovation and find the best Way forward.',
    ].join('\n'),
    pii: [
      'Priya Subramanian',
      '456-78-9012',
      'TX9048215',
      'P88412093',
      'priya.subramanian@workmail.test',
      '206-555-0144',
      '742 Maple Terrace, Apt 12',
      '1400 Cedar Court',
      'Derek Subramanian',
      'Hannah Brooks',
    ],
    mustKeep: ['Apex Cloud Systems Inc.', 'Court of law', 'Annual Salary', 'Drive innovation', 'Way forward'],
  },
  {
    name: 'en-train-3-consulting',
    text: [
      'CONSULTING AND NON-DISCLOSURE AGREEMENT',
      'Made between Olivia Martinez (Consultant, passport C7731904) and Brightleaf Studio Ltd., represented by Owen Whitaker.',
      'Consultant office: 310 Birch Place, Floor 3. Client office: 45 Harbor Circle, Suite 12A.',
      'Telephone: mobile 646-555-0177, backup +1 (312) 555-0133, email olivia@martinez-design.test.',
      'Wire fees to DE89 3704 0044 0532 0130 00. This clause stands in Place of prior drafts and brings the project full Circle.',
      'Intellectual Property belongs to Brightleaf Studio Ltd. upon receipt of the Office Suite deliverables.',
    ].join('\n'),
    pii: [
      'Olivia Martinez',
      'C7731904',
      'Owen Whitaker',
      '310 Birch Place, Floor 3',
      '45 Harbor Circle, Suite 12A',
      '646-555-0177',
      '+1 (312) 555-0133',
      'olivia@martinez-design.test',
      'DE89 3704 0044 0532 0130 00',
    ],
    mustKeep: ['Brightleaf Studio Ltd.', 'in Place of', 'full Circle', 'Office Suite', 'Intellectual Property'],
  },
  {
    name: 'en-train-4-loan',
    text: [
      'PERSONAL LOAN AGREEMENT',
      'Lender: Victor Kowalski. Borrower: Nadia Benali, date of birth 1991-08-22, SSN: 321-65-4987, Passport No. UK6510928.',
      'Guarantor: Samir Benali. Contact: tel. 305-555-0166, nadia.benali@mail.test.',
      'Borrower resides at 225 Willow Parkway, Apt. 8. Notice address: 88 Elm Trail.',
      'Interest Rate is 12% under the Civil Code. An audit Trail is kept either Way.',
    ].join('\n'),
    pii: [
      'Victor Kowalski',
      'Nadia Benali',
      '1991-08-22',
      '321-65-4987',
      'UK6510928',
      'Samir Benali',
      '305-555-0166',
      'nadia.benali@mail.test',
      '225 Willow Parkway, Apt. 8',
      '88 Elm Trail',
    ],
    mustKeep: ['Interest Rate', 'Civil Code', 'audit Trail', 'either Way'],
  },
];

const EN_HOLDOUT = [
  {
    name: 'en-holdout-1-vehicle',
    text: [
      'VEHICLE RENTAL AGREEMENT',
      'Between Liam O\'Connor (Lessee, passport IE4429108, born 04/19/1988, SSN: 654-32-1987) and Crestline Fleet Rentals LLC, represented by Tessa Lindholm.',
      'Pickup lot: 510 Aspen Drive, Unit 9. Return office: 1205 River Road, Suite 410.',
      'Driver\'s License CO5519820. Vehicle VIN 1HGCM82633A123456. Reach Lessee at 720-555-0151, liam.oconnor@fleettest.org, or @liam_oc.',
      'The Lessee may test Drive the vehicle on a one Way trip with a full Suite of safety accessories.',
    ].join('\n'),
    pii: [
      'Liam O\'Connor',
      'IE4429108',
      '04/19/1988',
      '654-32-1987',
      'Tessa Lindholm',
      '510 Aspen Drive, Unit 9',
      '1205 River Road, Suite 410',
      'CO5519820',
      '1HGCM82633A123456',
      '720-555-0151',
      'liam.oconnor@fleettest.org',
      '@liam_oc',
    ],
    mustKeep: ['Crestline Fleet Rentals LLC', 'test Drive', 'one Way', 'Suite of safety'],
  },
  {
    name: 'en-holdout-2-membership',
    text: [
      'MEMBERSHIP AND RETAINER AGREEMENT',
      'Customer: Elena Popescu, Passport FR9182736, SSN 789-01-2345. Account Holder: Ethan Morales. Signed by: Rachel Alvarez.',
      'Billing address: 630 Chestnut Way, Apt 3C. Studio address: 95 Summit Alley.',
      'Phone: 617-555-0129, international +44 20 7946 0958, email elena.popescu@demo.test. Card on file: 4532 8810 2294 6103.',
      'Harbor Fitness Inc. provides a Suite of classes designed to Drive results in the best Way possible.',
    ].join('\n'),
    pii: [
      'Elena Popescu',
      'FR9182736',
      '789-01-2345',
      'Ethan Morales',
      'Rachel Alvarez',
      '630 Chestnut Way, Apt 3C',
      '95 Summit Alley',
      '617-555-0129',
      '+44 20 7946 0958',
      'elena.popescu@demo.test',
      '4532 8810 2294 6103',
    ],
    mustKeep: ['Harbor Fitness Inc.', 'Suite of classes', 'Drive results', 'best Way'],
  },
];

const FOREIGN = [
  {
    name: 'en-foreign-1-roommates',
    text: [
      'ROOMMATE AGREEMENT',
      'This agreement is made on March 3, 2026 by and between Priya Raman and Tomas Lindqvist. The apartment is at 77 Maple Street, Apt. 4B, Springfield.',
      'Priya can be reached at priya.raman@mail.example or (212) 555-0147. Tomas holds passport No. C01X00T47.',
      'Rent is $900 per month, paid by the 5th.',
    ].join('\n'),
    pii: ['Priya Raman', 'Tomas Lindqvist', '77 Maple Street, Apt. 4B', 'priya.raman@mail.example', '(212) 555-0147', 'C01X00T47'],
    mustKeep: ['ROOMMATE AGREEMENT', 'Rent is $900 per month'],
  },
  {
    name: 'en-foreign-2-freelance',
    text: [
      'FREELANCE CONTRACT',
      "Client: Orchid Media Ltd, represented by Ms. Hannah O'Connor. Contractor: Daniel Kwame Mensah, born 14 June 1994, residing at 5 Harbour View Road, Flat 12, London.",
      'Bank account GB29 NWBK 6016 1331 9268 19. Phone: +44 20 7946 0958.',
    ].join('\n'),
    pii: ["Hannah O'Connor", 'Daniel Kwame Mensah', '14 June 1994', '5 Harbour View Road, Flat 12', 'GB29 NWBK 6016 1331 9268 19', '+44 20 7946 0958'],
    mustKeep: ['Orchid Media Ltd', 'FREELANCE CONTRACT'],
  },
  {
    name: 'en-foreign-3-loan',
    text: [
      'LOAN NOTE',
      'I, Marcus Bell, borrow $2,000 from Elena Petrova. I will repay it by 1 May 2026. If I am late, the lender may charge 5% a day.',
      'My driver license is D1234567 and my SSN is 987-65-4321.',
      'Signed: Marcus Bell',
    ].join('\n'),
    pii: ['Marcus Bell', 'Elena Petrova', 'D1234567', '987-65-4321'],
    mustKeep: ['$2,000', '1 May 2026', 'the lender may charge 5% a day'],
  },
  {
    name: 'en-foreign-4-offer',
    text: [
      'EMPLOYMENT OFFER',
      'Dear Aisha Karim,',
      'We offer you the position of Analyst at Blue River Bank. Your manager will be John Whitfield. You will work at 1200 Market Plaza, Suite 900.',
      'The Supreme Court of the State has jurisdiction. Drive safely.',
      'Sincerely,',
      'Laura Gomez, HR Director',
    ].join('\n'),
    pii: ['Aisha Karim', 'John Whitfield', '1200 Market Plaza, Suite 900', 'Laura Gomez'],
    mustKeep: ['Blue River Bank', 'Supreme Court of the State', 'Drive safely', 'HR Director'],
  },
];

for (const [label, contracts, total] of [['TRAIN', EN_TRAIN, 40], ['BLIND', EN_HOLDOUT, 23], ['FOREIGN', FOREIGN, 20]]) {
  test(`English contracts, ${label}: every personal value is hidden and ordinary words stay`, () => {
    assert.equal(contracts.flatMap(({ pii }) => pii).length, total);
    for (const { name, text, pii, mustKeep } of contracts) {
      const result = redact(text);
      assert.deepEqual(pii.filter((value) => result.text.includes(value)), [], name);
      assert.deepEqual(mustKeep.filter((words) => !result.text.includes(words)), [], name);
      assert.equal(restore(result.text, result.entries), text, name);
    }
  });
}

test('a street is hidden whole, and a greeting without a name is left alone', () => {
  assert.ok(!redact('You will work at 1200 Market Plaza, Suite 900.').text.includes('aza'));
  for (const greeting of ['Dear Customer, please sign.', 'Dear Sir or Madam,', 'Dear Hiring Manager,']) {
    assert.equal(redact(greeting).text, greeting);
  }
});

test('Russian contracts with English inserts hide foreign PII without hiding IT brands or court years', () => {
  const mixed = [
    '1. Исполнитель предоставляет 500 Google Drive, 10 One Drive, 100 Best Way и Dr. Web; споры по 2024 Supreme Court и 2025 High Court.',
    '2. Арендатор: Chloe Henderson, паспорт AB1234567, SSN: 123-45-6789, адрес: 18 Oak Drive, Suite 200, тел. 512-555-0188.',
    '3. Консультант: Robert Kim (Ким Роберт), паспорт № C01X00T47, driver license D9988776.',
  ].join('\n');
  const { text, entries } = redact(mixed);
  for (const keep of ['500 Google Drive', '10 One Drive', '100 Best Way', 'Dr. Web', '2024 Supreme Court', '2025 High Court']) {
    assert.ok(text.includes(keep), `must not falsely redact: ${keep}`);
  }
  for (const secret of ['Chloe Henderson', 'AB1234567', '123-45-6789', '18 Oak Drive, Suite 200', '512-555-0188', 'Robert Kim', 'Ким Роберт', 'C01X00T47', 'D9988776']) {
    assert.ok(!text.includes(secret), `must redact foreign PII inside Russian contract: ${secret}`);
  }
  assert.equal(restore(text, entries), mixed);
});

test('120,000-character adversarial inputs complete well under 2 seconds without regex backtracking hangs', () => {
  const inputs = [
    'ул. сатпаева' + ' '.repeat(119_980) + 'x',
    'сатпаева' + ' '.repeat(119_985) + 'x',
    'A-'.repeat(60_000),
    'between ' + 'alpha beta gamma '.repeat(7_000),
    ('18 Oak Drive, Suite 200, '.repeat(4_800)).slice(0, 120_000),
  ];
  for (const input of inputs) {
    const start = performance.now();
    redact(input);
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 2_000, `redaction took ${elapsed.toFixed(0)} ms on ${input.slice(0, 24)}…`);
  }
});

test('Kazakh district abbreviations, DOB, UK mobiles, apostrophe names, fractional houses, postal codes, and car models', () => {
  const sample = [
    'Tenant: D. O\'Connor, DOB: 03/14/1996, mobile 07700 900123.',
    'Address: 45/3 Oak Street, Cork T12 X8Y2.',
    'Alternative office: 18 Oak Drive, Suite 200, Austin, TX 78701 and 221B Baker Street, London NW1 6XE.',
    'Seller transfers a Toyota Camry (hereinafter the "Vehicle") to the Buyer.',
    'Мекенжайы: Ақсай-4 ш/а, 12-үй, 5-пәтер, 050031. Қосымша мекенжай: ш/а Орбита-3, 18-үй.',
    'Адрес регистрации: ул. Абая, д. 45/3, кв. 12, 050000.',
  ].join('\n');

  const { text, entries } = redact(sample);
  for (const secret of [
    "O'Connor",
    'D. O',
    '03/14/1996',
    '07700 900123',
    '45/3',
    'Oak Street',
    'T12 X8Y2',
    '78701',
    'NW1 6XE',
    'Ақсай-4',
    'Орбита-3',
    '050031',
    '050000',
  ]) {
    assert.equal(text.includes(secret), false, `must hide "${secret}" in:\n${text}`);
  }
  assert.ok(text.includes('Toyota Camry'), `must NOT hide car model Toyota Camry in:\n${text}`);
  assert.equal(restore(text, entries), sample);
});
