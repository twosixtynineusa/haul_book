// Run only through make demo-up. Fictional data for actual-app screenshots.
import { PrismaClient } from '@prisma/client';
import { readFile } from 'node:fs/promises';

if (new URL(process.env.DATABASE_URL).pathname !== '/haulbook_readme_demo') {
  throw new Error('Demo seeding is restricted to haulbook_readme_demo');
}
const prisma = new PrismaClient();
try {
  await prisma.inboxFile.deleteMany();
  await prisma.conversion.deleteMany();
  await prisma.storedOutput.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.company.deleteMany();
  const api = async (path, body, method = 'POST') => {
    const response = await fetch(`http://localhost:3000/api/v1/${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(`${path}: ${JSON.stringify(result)}`);
    return result;
  };
  const configs = [
    { name: 'ACME TRUCKING LLC', units: ['101', '102'], source: 'forza-eld' },
    { name: 'X Y Z FREIGHT LLC', units: ['201', '202'], source: 'motive' },
    { name: 'EXAMPLE TRANSPORT LLC', units: ['301'], source: 'wialon' },
  ];
  const companies = [];
  for (const [index, config] of configs.entries()) {
    const company = await api('companies', { name: config.name, contactName: 'Demo dispatcher', email: `demo${index + 1}@example.com`, notes: 'Fictional company for documentation screenshots.' });
    for (const unit of config.units) await api(`companies/${company.id}/trucks`, { unit, plate: `DEMO-${unit}`, notes: 'Fictional truck', odometer: '245000', odometerAsOf: '2026-09-30' });
    await api(`companies/${company.id}`, { source: config.source }, 'PATCH');
    companies.push({ ...config, id: company.id });
  }
  const convert = async (name, bytes, choice, odometers = {}) => {
    const form = new FormData();
    form.append('files', new Blob([bytes]), name);
    form.append('sources', JSON.stringify([choice]));
    form.append('odometers', JSON.stringify(odometers));
    const response = await fetch('http://localhost:3000/api/v1/conversions', { method: 'POST', body: form });
    if (!response.ok) throw new Error(await response.text());
  };
  const fixture = await readFile('/workspace/apps/api/test/fixtures/forza_ifta.csv', 'utf8');
  for (const unit of companies[0].units) {
    // The original sample has fictional unit 07; the explicit choice links each demo truck.
    await convert(`demo-forza-${unit}.csv`, fixture, { company: companies[0].name, unit });
  }
  const motive = await readFile('/workspace/apps/api/test/fixtures/1794000000-trip_reports_detail_by_vehicle.csv');
  await convert('demo-motive-trip-report.csv', motive, { company: companies[1].name, truckChoices: { 'Volvo 7': { unit: '201' }, '31': { unit: '202' } } });
  const wialon = await readFile('/workspace/apps/api/test/fixtures/22_IFTA_Single_Unit_Mileage_Report_11-06-2026_05-16-23_pm.csv');
  await convert('301_IFTA_Single_Unit_Mileage_Report_demo.csv', wialon, { company: companies[2].name, unit: '301' });
  console.log('Fictional demo ready: http://localhost:13100');
} finally {
  await prisma.$disconnect();
}
