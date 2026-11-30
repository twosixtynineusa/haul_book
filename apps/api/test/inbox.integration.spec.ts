import * as fs from 'node:fs';
import * as path from 'node:path';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { InboxListSchema, type InboxEntry } from '@haulbook/shared';
import { configureApp } from '../src/app.setup';
import { CompaniesService } from '../src/companies/companies.service';
import { InboxHttpModule } from '../src/inbox/inbox.controller';
import { InboxService } from '../src/inbox/inbox.service';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { INBOX_QUEUE } from '../src/queue/queue.module';
import { RAW, RAW_NAME, fixture } from './helpers/wialon-report';
import { bigRoadReport } from './helpers/big-road-report';

/**
 * The watched input folder end to end against a real Postgres 18
 * (DATABASE_URL_TEST) and real temp input/output folders (test/setup-env.ts).
 * Self-skips when no test DB is configured.
 */
const describeDb = process.env.DATABASE_URL_TEST ? describe : describe.skip;

const INPUT = process.env.INPUT_PATH as string;
const OUTPUT = process.env.OUTPUT_PATH as string;
const EXPECTED = fixture('promiles_expected_unit22_oct2026.csv').toString('utf8');
const COMPANY = 'ACME TRUCKING LLC';
const TODAY = new Date().toISOString().slice(0, 10);

function drop(rel: string, bytes: Buffer = RAW.bytes): void {
  fs.mkdirSync(path.dirname(path.join(INPUT, rel)), { recursive: true });
  fs.writeFileSync(path.join(INPUT, rel), bytes);
}

function clear(dir: string): void {
  for (const entry of fs.readdirSync(dir)) fs.rmSync(path.join(dir, entry), { recursive: true });
}

describeDb('Inbox — watched input folder (Postgres integration)', () => {
  let app: INestApplication;
  let inbox: InboxService;
  let companies: CompaniesService;
  let prisma: PrismaService;
  const queue = { add: jest.fn() };

  /** Two scans: the first notes the file, the second converts it once it's unchanged. */
  const settle = async () => {
    await inbox.scan();
    return inbox.scan();
  };
  const server = () => app.getHttpServer();
  /** Confirms a waiting file's new trucks as their own ProMiles unit #s (plus `more`). */
  const confirm = async (id: string, more: object = {}) => {
    const { newTrucks } = await inbox
      .list()
      .then(({ pending }) => pending.find((p) => p.id === id)!);
    const res = await request(server())
      .patch(`/api/v1/inbox/${id}`)
      .send({ promilesUnits: Object.fromEntries(newTrucks.map((u) => [u, u])), ...more })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'converted' });
    return res.body as InboxEntry;
  };
  /** Saves ACME TRUCKING LLC's trucks, so files for them convert without asking. */
  const known = (units: string[], company = COMPANY) => companies.record([{ company, units }]);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule, InboxHttpModule] })
      .overrideProvider(getQueueToken(INBOX_QUEUE))
      .useValue(queue)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    inbox = moduleRef.get(InboxService);
    companies = moduleRef.get(CompaniesService);
    prisma = moduleRef.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.inboxFile.deleteMany();
    await prisma.conversion.deleteMany();
    await prisma.storedOutput.deleteMany();
    await prisma.company.deleteMany();
    clear(INPUT);
    clear(OUTPUT);
  });

  afterAll(async () => {
    await app.close();
    fs.rmSync(INPUT, { recursive: true, force: true });
    fs.rmSync(OUTPUT, { recursive: true, force: true });
  });

  it('converts a report dropped in a company sub-folder and archives the source', async () => {
    drop(`${COMPANY}/${RAW_NAME}`);

    expect(await inbox.scan()).toMatchObject({ found: 1, converted: 0 }); // first sighting
    // A truck not saved yet waits for its ProMiles unit # to be confirmed.
    expect(await inbox.scan()).toMatchObject({ needsInput: 1, converted: 0 });
    const [held] = (await inbox.list()).pending;
    expect(held).toMatchObject({
      company: COMPANY,
      unit: '22',
      needs: ['promilesUnit'],
      newTrucks: ['22'],
    });
    await confirm(held.id);

    const output = 'ACME-TRUCKING-LLC_unit-22_2026-10.csv';
    expect(fs.readFileSync(path.join(OUTPUT, output), 'utf8')).toBe(EXPECTED);
    expect(fs.existsSync(path.join(INPUT, COMPANY, RAW_NAME))).toBe(false);
    const archived = `archive/${TODAY}/${COMPANY}/${RAW_NAME}`;
    expect(fs.existsSync(path.join(INPUT, archived))).toBe(true);

    const list = InboxListSchema.parse((await request(server()).get('/api/v1/inbox')).body);
    expect(list.pending).toEqual([]);
    expect(list.recent).toEqual([
      expect.objectContaining({
        status: 'converted',
        company: COMPANY,
        unit: '22',
        format: 'wialon',
        outputs: [output],
        archivedPath: archived,
      }),
    ]);
    // Added to the company list on its own, with Wialon approved and the truck's activity.
    const [saved] = (await companies.list()).companies;
    expect(saved).toMatchObject({ name: COMPANY, source: 'wialon' });
    expect(saved.trucks).toEqual([
      expect.objectContaining({ unit: '22', lastSource: 'wialon', lastPeriodEnd: '2026-10-31' }),
    ]);
    // And logged in the history, linked to the company and truck.
    const logged = await prisma.conversion.findMany();
    expect(logged).toEqual([
      expect.objectContaining({
        companyId: saved.id,
        unitId: saved.trucks[0].id,
        companyName: COMPANY,
        unitNumber: '22',
        origin: 'inbox',
        source: 'wialon',
        sourceFile: RAW_NAME,
        outputFile: output,
        beginOdo: null,
      }),
    ]);
    expect((await prisma.storedOutput.findUnique({ where: { name: output } }))?.csv).toBe(EXPECTED);
    const other = await companies.create({ name: 'OTHER TEST LLC' });
    expect((await inbox.list(other.id)).recent).toEqual([]);
    expect((await inbox.list(saved.id, saved.trucks[0].id)).recent).toHaveLength(1);
    // The database copy still downloads when a host folder file is moved or removed.
    fs.unlinkSync(path.join(OUTPUT, output));
    const downloaded = await request(server()).get(`/api/v1/outputs/${output}`).expect(200);
    expect(downloaded.text).toBe(EXPECTED);
    const files = await request(server()).get(`/api/v1/outputs?companyId=${saved.id}`).expect(200);
    expect(files.body.files.map((f: { name: string }) => f.name)).toEqual([output]);
    expect(
      (await request(server()).get(`/api/v1/outputs?companyId=${other.id}`)).body.files,
    ).toEqual([]);
  });

  it('starts a truck at its saved odometer and saves where it ends', async () => {
    const day = (m: number, d: number) => new Date(Date.UTC(2026, m - 1, d));
    await companies.record([
      {
        company: COMPANY,
        units: ['22'],
        odometers: [{ unit: '22', reading: 5000, asOf: day(9, 30) }],
      },
    ]);
    drop(`${COMPANY}/${RAW_NAME}`);
    expect(await settle()).toMatchObject({ converted: 1 });

    const csv = fs.readFileSync(path.join(OUTPUT, fs.readdirSync(OUTPUT)[0]), 'utf8');
    expect(csv.split('\n')[2].split(',')[3]).toBe('5000');
    const saved = await companies.savedOdometers([{ company: COMPANY, unit: '22' }]);
    expect([...saved.values()]).toEqual([{ reading: 8618, asOf: day(10, 31) }]);
  });

  it('holds a file from another source until confirmed, which replaces the approved one', async () => {
    // Its approved source is Ezlogz; this one is a Wialon export.
    await companies.record([{ company: COMPANY, units: ['22'], source: 'ezlogz' }]);
    drop(`${COMPANY}/${RAW_NAME}`);
    expect(await settle()).toMatchObject({ needsInput: 1, converted: 0 });

    const [held] = InboxListSchema.parse(
      (await request(server()).get('/api/v1/inbox')).body,
    ).pending;
    expect(held).toMatchObject({
      status: 'needs_input',
      company: COMPANY,
      format: 'wialon',
      needs: ['source'],
      knownSource: 'ezlogz',
    });
    expect(fs.readdirSync(OUTPUT)).toEqual([]);
    expect(await inbox.scan()).toMatchObject({ converted: 0 }); // still waiting for the user

    const res = await request(server())
      .patch(`/api/v1/inbox/${held.id}`)
      .send({ confirmSource: true })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'converted', needs: [] });
    expect(await companies.approvedSources([COMPANY])).toEqual(
      new Map([[COMPANY.toLowerCase(), 'wialon']]),
    );

    // From now on the company's Wialon files convert without asking.
    drop(
      `${COMPANY}/${RAW_NAME.replace('05-16-23', '09-00-00')}`,
      Buffer.concat([RAW.bytes, Buffer.from('\r\n')]),
    );
    expect(await settle()).toMatchObject({ converted: 1, needsInput: 0 });
  });

  it('asks which source a shared-layout file is from, then remembers it for the company', async () => {
    const name = 'Vehicle-7-123456-mileage-report_20261001-20261031_1794000000000.csv';
    drop(name, fixture(name));
    expect(await settle()).toMatchObject({ needsInput: 1 });

    const [held] = InboxListSchema.parse(
      (await request(server()).get('/api/v1/inbox')).body,
    ).pending;
    expect(held).toMatchObject({
      company: COMPANY, // from the file's Carrier line
      unit: '7',
      format: null,
      formatOptions: ['bellamsp-anir', 'hos247', 'quick-e-logs'],
      // Truck 7 is new as well: both are asked at once.
      needs: ['format', 'promilesUnit'],
      newTrucks: ['7'],
    });

    const res = await confirm(held.id, { format: 'hos247' });
    expect(res).toMatchObject({ status: 'converted', format: 'hos247', formatOptions: [] });

    // The company is HOS 247 now: its next file in this layout converts without asking.
    drop(
      name.replace('1794000000000', '1794000000001'),
      Buffer.concat([fixture(name), Buffer.from('\n')]),
    );
    expect(await settle()).toMatchObject({ converted: 1, needsInput: 0 });
    expect((await inbox.list()).recent[0]).toMatchObject({ status: 'converted', format: 'hos247' });
  });

  it.each(['hos247', 'quick-e-logs'] as const)(
    'uses the approved %s source for a shared CSV',
    async (source) => {
      await companies.record([{ company: COMPANY, units: ['7'], source }]);
      const name = 'Vehicle-7-123456-mileage-report_20261001-20261031_1794000000000.csv';
      drop(name, fixture(name));
      expect(await settle()).toMatchObject({ converted: 1, needsInput: 0 });
      expect((await inbox.list()).recent[0]).toMatchObject({ format: source, status: 'converted' });
    },
  );

  it('converts Forza with company and truck from the report', async () => {
    await known(['07']);
    drop('random.csv', fixture('forza_ifta.csv'));
    expect(await settle()).toMatchObject({ converted: 1 });
    expect((await inbox.list()).recent[0]).toMatchObject({
      format: 'forza-eld',
      company: COMPANY,
      unit: '07',
    });
    expect(fs.readFileSync(path.join(OUTPUT, fs.readdirSync(OUTPUT)[0]), 'utf8')).toBe(
      fixture('promiles_expected_forza_oct2026.csv').toString(),
    );
  });

  it('holds Big Road for a period and confirms it without guessing dates', async () => {
    await known(['007']);
    const file = bigRoadReport();
    drop(`${COMPANY}/${file.name}`, file.bytes);
    expect(await settle()).toMatchObject({ converted: 0, needsInput: 1 });
    const [held] = (await inbox.list()).pending;
    expect(held).toMatchObject({ format: 'big-road', needs: ['period'], suggestedPeriod: null });
    await confirm(held.id, { period: { begin: '2026-10-01', end: '2026-10-31' } });
    expect(fs.readFileSync(path.join(OUTPUT, fs.readdirSync(OUTPUT)[0]), 'utf8')).toBe(
      fixture('promiles_expected_big_road_oct2026.csv').toString(),
    );
  });

  it('writes nothing for Big Road Unknown mileage', async () => {
    const file = bigRoadReport({
      headers: ['Truck', 'OR', 'Unknown', 'Total (mi)'],
      rows: [['007', 100, 45, 145]],
    });
    drop(`${COMPANY}/${file.name}`, file.bytes);
    await settle();
    expect(fs.readdirSync(OUTPUT)).toEqual([]);
    expect(await prisma.conversion.count()).toBe(0);
    expect((await inbox.list()).pending[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('Unknown miles'),
    });
  });

  it('waits until a file stops changing before picking it up', async () => {
    drop(RAW_NAME, RAW.bytes.subarray(0, 100));
    await inbox.scan();
    drop(RAW_NAME); // still being copied: bigger now
    expect(await inbox.scan()).toMatchObject({ converted: 0, needsInput: 0 });
    expect((await inbox.list()).pending[0]).toMatchObject({ status: 'waiting' });
  });

  it('settles a file whose mtime has nanosecond precision', async () => {
    await known(['22']);
    drop(`${COMPANY}/${RAW_NAME}`);
    const seconds = 1794031083.0530722; // as stat'd on a host ext4 bind mount
    fs.utimesSync(path.join(INPUT, COMPANY, RAW_NAME), seconds, seconds);
    await inbox.scan();
    // Stored as whole ms: a sub-ms float didn't round-trip through Postgres exactly on the
    // host bind mount, so the file looked changed on every scan and never converted.
    const [row] = await prisma.inboxFile.findMany();
    expect(row.mtimeMs).toBe(Math.trunc(fs.statSync(path.join(INPUT, row.path)).mtimeMs));
    expect(await inbox.scan()).toMatchObject({ converted: 1 });
  });

  it('asks for the company in the portal, then converts and archives on submit', async () => {
    drop(RAW_NAME);
    expect(await settle()).toMatchObject({ needsInput: 1 });

    const { pending } = await inbox.list();
    expect(pending).toEqual([
      expect.objectContaining({
        status: 'needs_input',
        unit: '22',
        company: null,
        needs: ['company'],
      }),
    ]);
    expect(fs.existsSync(path.join(INPUT, RAW_NAME))).toBe(true); // stays until resolved

    // A later scan leaves it alone — it's waiting for the user.
    expect(await inbox.scan()).toMatchObject({ needsInput: 0, converted: 0 });

    // Its company in: truck 22 is new there, so it asks for that too.
    const named = await request(server())
      .patch(`/api/v1/inbox/${pending[0].id}`)
      .send({ company: COMPANY })
      .expect(200);
    expect(named.body).toMatchObject({ status: 'needs_input', needs: ['promilesUnit'] });
    const res = await confirm(pending[0].id);
    expect(res).toMatchObject({ status: 'converted', company: COMPANY });
    expect(fs.existsSync(path.join(INPUT, 'archive', TODAY, RAW_NAME))).toBe(true);
    expect(fs.readdirSync(OUTPUT)).toEqual(['ACME-TRUCKING-LLC_unit-22_2026-10.csv']);
  });

  it('fills in the company when exactly one saved company runs that unit #', async () => {
    await companies.record([{ company: COMPANY, units: ['22'] }]);
    drop(RAW_NAME);
    expect(await settle()).toMatchObject({ converted: 1 });
    expect((await inbox.list()).recent[0]).toMatchObject({ company: COMPANY });

    // Two companies with unit 22: ambiguous, so it asks.
    await companies.record([{ company: 'XYZ FREIGHT LLC', units: ['22'] }]);
    drop(RAW_NAME.replace('05-16-23', '07-00-00'), Buffer.concat([RAW.bytes, Buffer.from('\r\n')]));
    expect(await settle()).toMatchObject({ needsInput: 1 });
    const [held] = (await inbox.list()).pending;
    expect(held).toMatchObject({
      company: null,
      companyOptions: [COMPANY, 'XYZ FREIGHT LLC'],
      needs: ['company'],
    });
    const res = await request(server())
      .patch(`/api/v1/inbox/${held.id}`)
      .send({ company: 'XYZ FREIGHT LLC' })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'converted', company: 'XYZ FREIGHT LLC' });
  });

  it('waits for the period of a Motive distance summary, offering the likely month', async () => {
    const name = '1794000000-distance_summary_by_vehicle.csv';
    await known(['12', 'Volvo 9']);
    drop(`${COMPANY}/${name}`, fixture(name));
    expect(await settle()).toMatchObject({ needsInput: 1 });
    const [held] = (await inbox.list()).pending;
    expect(held).toMatchObject({
      format: 'motive',
      company: COMPANY,
      units: ['12', 'Volvo 9'],
      period: null,
      suggestedPeriod: { begin: '2026-10-01', end: '2026-10-31' },
      needs: ['period'],
    });

    const period = { begin: '2026-10-01', end: '2026-10-31' };
    const res = await request(server())
      .patch(`/api/v1/inbox/${held.id}`)
      .send({ period })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'converted', period, needs: [] });
    expect(fs.readFileSync(path.join(OUTPUT, res.body.outputs[0]), 'utf8')).toBe(
      fixture('promiles_expected_motive_summary_2trucks_oct2026.csv').toString('utf8'),
    );
  });

  it('converts a Motive file holding two trucks for the one company running both', async () => {
    const name = '1794000000-trip_reports_detail_by_vehicle.csv';
    // XYZ also runs a unit 31, but only ACME runs both trucks in the file.
    await companies.record([
      { company: COMPANY, units: ['Volvo 7', '31'], source: 'motive' },
      { company: 'XYZ FREIGHT LLC', units: ['31'], source: 'motive' },
    ]);
    drop(name, fixture(name));
    expect(await settle()).toMatchObject({ converted: 1 });
    expect((await inbox.list()).recent[0]).toMatchObject({
      status: 'converted',
      format: 'motive',
      company: COMPANY,
      unit: null,
      units: ['Volvo 7', '31'],
      outputs: ['ACME-TRUCKING-LLC_units-Volvo-7-31_2026-10.csv'],
    });
  });

  it('asks for the unit # and the format when the file doesn’t carry them', async () => {
    drop('october.csv');
    drop('excel-swift-q4.xlsx', Buffer.from('PK\u0003\u0004 not really excel'));
    await settle();
    const pending = [...(await inbox.list()).pending].sort((a, b) => a.name.localeCompare(b.name));
    expect(pending.map((p) => [p.name, p.status, p.needs])).toEqual([
      ['excel-swift-q4.xlsx', 'needs_input', ['format']],
      ['october.csv', 'needs_input', ['company', 'unit']],
    ]);

    // Picking a format that can't read it fails with the reason; dismiss moves it to failed/.
    const [swift, october] = pending;
    const picked = await request(server())
      .patch(`/api/v1/inbox/${swift.id}`)
      .send({ format: 'swift' })
      .expect(200);
    expect(picked.body).toMatchObject({ status: 'failed' });
    expect(picked.body.error).toMatch(/can't be read \(not an Excel 97–2003/);

    await request(server()).post(`/api/v1/inbox/${swift.id}/dismiss`).expect(200);
    expect(fs.existsSync(path.join(INPUT, 'failed', 'excel-swift-q4.xlsx'))).toBe(true);

    const done = await request(server())
      .patch(`/api/v1/inbox/${october.id}`)
      .send({ company: COMPANY, unit: '22', promilesUnits: { '22': '22' } })
      .expect(200);
    expect(done.body).toMatchObject({ status: 'converted', unit: '22' });
  });

  it('archives a re-dropped identical file as a duplicate instead of converting it twice', async () => {
    await known(['22']);
    drop(`${COMPANY}/${RAW_NAME}`);
    await settle();
    drop(`${COMPANY}/${RAW_NAME}`); // same bytes again
    expect(await settle()).toMatchObject({ duplicates: 1, converted: 0 });
    expect(fs.readdirSync(OUTPUT)).toHaveLength(1);
    expect(fs.readdirSync(path.join(INPUT, 'archive', TODAY, COMPANY)).sort()).toEqual([
      RAW_NAME,
      RAW_NAME.replace('.csv', '_2.csv'),
    ]);
  });

  it('converts a re-dropped file again once its company was deleted', async () => {
    await known(['22']);
    drop(`${COMPANY}/${RAW_NAME}`);
    await settle();
    const [saved] = (await companies.list()).companies;
    await companies.remove(saved.id);

    // Not a duplicate: it waits, as truck 22 is new again.
    drop(`${COMPANY}/${RAW_NAME}`);
    expect(await settle()).toMatchObject({ needsInput: 1, duplicates: 0 });
    await confirm((await inbox.list()).pending[0].id);
    expect(fs.readdirSync(OUTPUT).sort()).toEqual([
      'ACME-TRUCKING-LLC_unit-22_2026-10.csv',
      'ACME-TRUCKING-LLC_unit-22_2026-10_2.csv',
    ]);
    // Converted once more: a third drop is a duplicate again.
    drop(`${COMPANY}/${RAW_NAME}`);
    expect(await settle()).toMatchObject({ converted: 0, duplicates: 1 });
  });

  it('converts a re-dropped file again once its truck was deleted, not after a merge or move', async () => {
    await known(['22']);
    drop(`${COMPANY}/${RAW_NAME}`);
    await settle();
    // Merged into another spelling: the truck (and its history) live on there.
    const other = await companies.create({ name: 'ACME TRUCKING' });
    const [saved] = (await companies.list()).companies.filter((c) => c.name === COMPANY);
    const merged = await companies.merge(saved.id, other.id);
    drop(`${COMPANY}/${RAW_NAME}`);
    expect(await settle()).toMatchObject({ converted: 0, duplicates: 1 });

    // Moved to another company: still the same truck, still converted.
    const other2 = await companies.create({ name: 'X Y Z FREIGHT LLC' });
    const moved = await companies.moveTruck(merged.id, merged.trucks[0].id, other2.id);
    drop(`${COMPANY}/${RAW_NAME}`);
    expect(await settle()).toMatchObject({ converted: 0, duplicates: 1 });

    await companies.removeTruck(other2.id, moved.truckId);
    drop(`${COMPANY}/${RAW_NAME}`);
    expect(await settle()).toMatchObject({ needsInput: 1, duplicates: 0 });
    await confirm((await inbox.list()).pending[0].id);
    expect(fs.readdirSync(OUTPUT)).toHaveLength(2);
  });

  it('converts fleet trucks independently, keeps the source pending, and never repeats completed trucks', async () => {
    const name = '1794000000-trip_reports_detail_by_vehicle.csv';
    await companies.record([
      {
        company: COMPANY,
        units: ['007', '008'],
        source: 'motive',
        promilesUnits: { '007': '9007', '008': '9008' },
      },
    ]);
    drop(name, fixture(name));
    await settle();
    const pending = (await inbox.list()).pending[0];
    const first = await inbox.resolve(pending.id, {
      company: COMPANY,
      truckChoices: { 'Volvo 7': { unit: '007' }, '31': { include: false } },
    });
    expect(first).toMatchObject({
      status: 'needs_input',
      needs: ['selection'],
      completedUnits: ['Volvo 7'],
      archivedPath: null,
    });
    expect(first.outputs).toHaveLength(1);
    expect(fs.existsSync(path.join(INPUT, name))).toBe(true);
    expect((await prisma.conversion.findMany()).map((row) => row.unitNumber)).toEqual(['007']);
    await inbox.scan();
    expect(await prisma.conversion.count()).toBe(1);
    drop('duplicate-fleet.csv', fixture(name));
    expect(await settle()).toMatchObject({ duplicates: 1, converted: 0 });
    const second = await inbox.resolve(pending.id, {
      truckChoices: { 'Volvo 7': { unit: '007', include: true }, '31': { unit: '008' } },
    });
    expect(second).toMatchObject({ status: 'converted', completedUnits: ['Volvo 7', '31'] });
    expect(second.outputs).toHaveLength(2);
    expect(fs.existsSync(path.join(INPUT, name))).toBe(false);
    expect((await prisma.conversion.findMany()).map((row) => row.unitNumber).sort()).toEqual([
      '007',
      '008',
    ]);
    expect((await companies.list()).companies[0].trucks.map((truck) => truck.unit).sort()).toEqual([
      '007',
      '008',
    ]);
    const rerun = await inbox.reprocess(pending.id);
    expect(rerun.status).toBe('converted');
    expect(await prisma.conversion.count()).toBe(2);
  });

  it('converts a Motive file again only for the truck deleted since', async () => {
    const name = '1794000000-trip_reports_detail_by_vehicle.csv';
    await companies.record([{ company: COMPANY, units: ['Volvo 7', '31'], source: 'motive' }]);
    drop(name, fixture(name));
    await settle();
    const [saved] = (await companies.list()).companies;
    await companies.removeTruck(saved.id, saved.trucks.find((t) => t.unit === '31')!.id);

    // Nothing else says whose truck 31 is: the company still running Volvo 7 stands in. Only
    // 31 converts, and being new again, it's the one truck asked about.
    drop(name, fixture(name));
    expect(await settle()).toMatchObject({ needsInput: 1, duplicates: 0 });
    const [held] = (await inbox.list()).pending;
    expect(held).toMatchObject({ company: COMPANY, needs: ['promilesUnit'], newTrucks: ['31'] });
    await confirm(held.id);
    expect((await inbox.list()).recent[0]).toMatchObject({
      status: 'converted',
      company: COMPANY,
      units: ['Volvo 7', '31'],
      outputs: ['ACME-TRUCKING-LLC_unit-31_2026-10.csv'],
    });
    const logged = await prisma.conversion.findMany();
    expect(logged.map((r) => r.unitNumber).sort()).toEqual(['31', '31', 'Volvo 7']);

    drop(name, fixture(name));
    expect(await settle()).toMatchObject({ converted: 0, duplicates: 1 });
  });

  describe('ProMiles unit #s', () => {
    const MOTIVE = '1794000000-trip_reports_detail_by_vehicle.csv';

    it('writes a new truck under the ProMiles unit # confirmed for it, then remembers it', async () => {
      drop(`${COMPANY}/${MOTIVE}`, fixture(MOTIVE));
      expect(await settle()).toMatchObject({ needsInput: 1, converted: 0 });
      const [held] = (await inbox.list()).pending;
      expect(held).toMatchObject({ needs: ['promilesUnit'], newTrucks: ['Volvo 7', '31'] });

      const res = await request(server())
        .patch(`/api/v1/inbox/${held.id}`)
        .send({ promilesUnits: { 'Volvo 7': '2017', '31': '31' } })
        .expect(200);
      const output = 'ACME-TRUCKING-LLC_units-2017-31_from-Volvo-7-31_2026-10.csv';
      expect(res.body).toMatchObject({ status: 'converted', outputs: [output] });
      const rows = fs.readFileSync(path.join(OUTPUT, output), 'utf8').split('\n');
      const units = rows
        .slice(2)
        .map((r) => r.split(',')[0])
        .filter(Boolean);
      expect(units).toEqual(expect.arrayContaining(['2017', '31']));
      expect(units).not.toContain('Volvo 7');

      // Saved on the trucks, and in the history next to the truck # from the file.
      const [saved] = (await companies.list()).companies;
      expect(saved.trucks.map((t) => [t.unit, t.promilesUnit])).toEqual([
        ['31', '31'],
        ['Volvo 7', '2017'],
      ]);
      const logged = await prisma.conversion.findMany({ orderBy: { unitNumber: 'asc' } });
      expect(logged.map((r) => [r.unitNumber, r.promilesUnit])).toEqual([
        ['31', null],
        ['Volvo 7', '2017'],
      ]);

      // Its next file converts on its own, under the saved numbers.
      drop(
        `${COMPANY}/${MOTIVE.replace('1794000000', '1794000001')}`,
        Buffer.concat([fixture(MOTIVE), Buffer.from('\n')]),
      );
      expect(await settle()).toMatchObject({ converted: 1, needsInput: 0 });
      expect((await inbox.list()).recent[0].outputs).toEqual([output.replace('.csv', '_2.csv')]);
    });

    it('refuses a ProMiles unit # another truck of the company already sends', async () => {
      await known(['22']);
      drop(`${COMPANY}/${MOTIVE}`, fixture(MOTIVE));
      await settle();
      const [held] = (await inbox.list()).pending;

      const clash = await request(server())
        .patch(`/api/v1/inbox/${held.id}`)
        .send({ promilesUnits: { 'Volvo 7': '22', '31': '31' } })
        .expect(200);
      expect(clash.body).toMatchObject({ status: 'failed', newTrucks: ['Volvo 7'] });
      expect(clash.body.error).toMatch(/22 is already truck 22's/);
      expect(fs.readdirSync(OUTPUT)).toEqual([]);

      // Another number: it converts (the earlier entry for 31 is kept).
      const res = await request(server())
        .patch(`/api/v1/inbox/${held.id}`)
        .send({ promilesUnits: { 'Volvo 7': '2017' } })
        .expect(200);
      expect(res.body).toMatchObject({ status: 'converted' });
    });
  });

  describe('undoing a processed file', () => {
    const OUT = 'ACME-TRUCKING-LLC_unit-22_2026-10.csv';
    const ARCHIVED = `archive/${TODAY}/${COMPANY}/${RAW_NAME}`;
    const day = (m: number, d: number) => new Date(Date.UTC(2026, m - 1, d));
    const reprocess = (id: string) => request(server()).post(`/api/v1/inbox/${id}/reprocess`);

    it('deletes a row with its archived source, ProMiles file and history', async () => {
      await known(['22']);
      drop(`${COMPANY}/${RAW_NAME}`);
      await settle();
      drop(`${COMPANY}/${RAW_NAME}`);
      await settle();
      const { recent } = await inbox.list();
      const converted = recent.find((r) => r.status === 'converted')!;
      const duplicate = recent.find((r) => r.status === 'duplicate')!;
      const archivedDir = path.join(INPUT, 'archive', TODAY, COMPANY);

      // A duplicate produced nothing: its row and its own archived copy go, nothing else.
      await request(server()).delete(`/api/v1/inbox/${duplicate.id}`).expect(204);
      expect(fs.readdirSync(archivedDir)).toEqual([RAW_NAME]);
      expect(fs.readdirSync(OUTPUT)).toEqual([OUT]);
      expect(await prisma.conversion.count()).toBe(1);

      await request(server()).delete(`/api/v1/inbox/${converted.id}`).expect(204);
      expect(fs.readdirSync(OUTPUT)).toEqual([]);
      expect(await prisma.conversion.count()).toBe(0);
      expect((await inbox.list()).recent).toEqual([]);
      // The source is gone, and so are the folders it left empty; archive/ itself stays.
      expect(fs.existsSync(path.join(INPUT, ARCHIVED))).toBe(false);
      expect(fs.readdirSync(path.join(INPUT, 'archive'))).toEqual([]);
      // The truck is back to never converted.
      const [saved] = (await companies.list()).companies;
      expect(saved.trucks).toEqual([
        expect.objectContaining({
          unit: '22',
          lastSource: null,
          lastPeriodEnd: null,
          lastConvertedAt: null,
        }),
      ]);

      // The same file now converts again, under the name that was freed.
      drop(`${COMPANY}/${RAW_NAME}`);
      expect(await settle()).toMatchObject({ converted: 1, duplicates: 0 });
      expect(fs.readdirSync(OUTPUT)).toEqual([OUT]);
      await request(server()).delete(`/api/v1/inbox/${converted.id}`).expect(404);
    });

    it('converts a file again in place with a corrected company, replacing what it produced', async () => {
      await known(['22']);
      drop(`${COMPANY}/${RAW_NAME}`);
      await settle();
      const [row] = (await inbox.list()).recent;

      const res = await reprocess(row.id)
        .send({ company: 'X Y Z FREIGHT LLC', promilesUnits: { '22': '22' } })
        .expect(200);
      const output = 'X-Y-Z-FREIGHT-LLC_unit-22_2026-10.csv';
      expect(res.body).toMatchObject({
        id: row.id,
        status: 'converted',
        company: 'X Y Z FREIGHT LLC',
        unit: '22',
        outputs: [output],
        archivedPath: ARCHIVED,
      });
      expect(fs.readdirSync(OUTPUT)).toEqual([output]);
      expect(fs.existsSync(path.join(INPUT, COMPANY, RAW_NAME))).toBe(false);
      expect(await prisma.conversion.findMany()).toEqual([
        expect.objectContaining({ companyName: 'X Y Z FREIGHT LLC', outputFile: output }),
      ]);
    });

    it('starts a file converted again at the odometer it began from the first time', async () => {
      await companies.record([
        {
          company: COMPANY,
          units: ['22'],
          odometers: [{ unit: '22', reading: 5000, asOf: day(9, 30) }],
        },
      ]);
      drop(`${COMPANY}/${RAW_NAME}`);
      await settle();
      const [row] = (await inbox.list()).recent;

      const res = await reprocess(row.id).expect(200);
      expect(res.body).toMatchObject({ status: 'converted', outputs: [OUT] });
      const csv = fs.readFileSync(path.join(OUTPUT, OUT), 'utf8');
      expect(csv.split('\n')[2].split(',')[3]).toBe('5000');
      const saved = await companies.savedOdometers([{ company: COMPANY, unit: '22' }]);
      expect([...saved.values()]).toEqual([{ reading: 8618, asOf: day(10, 31) }]);
      expect(await prisma.conversion.count()).toBe(1);

      // Deleted: the truck's odometer is back where the report began.
      await request(server()).delete(`/api/v1/inbox/${row.id}`).expect(204);
      const back = await companies.savedOdometers([{ company: COMPANY, unit: '22' }]);
      expect([...back.values()]).toEqual([{ reading: 5000, asOf: day(9, 30) }]);
    });

    it('brings a set-aside file back from failed/ to wait for input again', async () => {
      drop(RAW_NAME);
      await settle();
      const [waiting] = (await inbox.list()).pending;
      await request(server()).post(`/api/v1/inbox/${waiting.id}/dismiss`).expect(200);

      const back = await reprocess(waiting.id).expect(200);
      expect(back.body).toMatchObject({ status: 'needs_input', needs: ['company'] });
      expect(fs.existsSync(path.join(INPUT, RAW_NAME))).toBe(true);
      expect(fs.existsSync(path.join(INPUT, 'failed', RAW_NAME))).toBe(false);
      // A scan leaves it alone, like any file waiting for the user.
      expect(await inbox.scan()).toMatchObject({ found: 1, converted: 0, needsInput: 0 });
    });

    it('deletes a set-aside file from failed/ along with its row', async () => {
      drop(`${COMPANY}/${RAW_NAME}`);
      await settle();
      const [waiting] = (await inbox.list()).pending;
      await request(server()).post(`/api/v1/inbox/${waiting.id}/dismiss`).expect(200);
      expect(fs.existsSync(path.join(INPUT, 'failed', COMPANY, RAW_NAME))).toBe(true);

      await request(server()).delete(`/api/v1/inbox/${waiting.id}`).expect(204);
      expect(fs.readdirSync(path.join(INPUT, 'failed'))).toEqual([]);
      expect((await inbox.list()).recent).toEqual([]);
    });

    it('refuses a file still in the input folder, or one whose archived source is gone', async () => {
      drop(RAW_NAME);
      await settle();
      const [waiting] = (await inbox.list()).pending;
      await request(server()).delete(`/api/v1/inbox/${waiting.id}`).expect(400);
      await reprocess(waiting.id).expect(400);
      await reprocess('nope').expect(404);
      await request(server()).delete('/api/v1/inbox/nope').expect(404);

      const done = await request(server())
        .patch(`/api/v1/inbox/${waiting.id}`)
        .send({ company: COMPANY, promilesUnits: { '22': '22' } })
        .expect(200);
      fs.rmSync(path.join(INPUT, done.body.archivedPath));
      const gone = await reprocess(waiting.id).send({ company: 'X Y Z FREIGHT LLC' }).expect(400);
      expect(gone.body.message).toMatch(/no longer in archive/);
      // Still converted, with what it produced.
      expect((await inbox.list()).recent[0]).toMatchObject({
        status: 'converted',
        company: COMPANY,
        outputs: [OUT],
      });
      expect(fs.readdirSync(OUTPUT)).toEqual([OUT]);
    });
  });

  it('forgets files taken back out, and ignores partial downloads and its own folders', async () => {
    drop(RAW_NAME);
    drop('report.csv.crdownload');
    drop('.hidden.csv');
    drop('notes.docx', Buffer.from('hi'));
    drop(`archive/${TODAY}/old.csv`);
    expect(await inbox.scan()).toMatchObject({ found: 1 });

    fs.rmSync(path.join(INPUT, RAW_NAME));
    await inbox.scan();
    expect((await inbox.list()).pending).toEqual([]);
  });

  it('queues a scan on demand and validates portal input', async () => {
    await request(server()).post('/api/v1/inbox/scan').expect(202, { queued: true });
    expect(queue.add).toHaveBeenCalledWith('scan', {}, expect.anything());

    await request(server()).patch('/api/v1/inbox/nope').send({ company: COMPANY }).expect(404);
    drop(RAW_NAME);
    await settle();
    const [file] = (await inbox.list()).pending;
    const bad = await request(server())
      .patch(`/api/v1/inbox/${file.id}`)
      .send({ unit: 'a/b' })
      .expect(400);
    expect(bad.body.message).toMatch(/unit: Unit # cannot contain/);
  });
});
