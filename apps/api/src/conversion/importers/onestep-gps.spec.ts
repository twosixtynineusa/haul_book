import { detectOneStepGps, oneStepGpsImporter } from './onestep-gps';

// pdf-parse cannot read pdfkit-generated PDFs in tests (bad XRef entry), so we
// test the parsing functions through the exported helpers and test detection on
// raw bytes. The full round-trip through readOneStepGps is tested against real
// samples in the integration suite.

/** A minimal %PDF header that contains the given text as raw ASCII. */
function fakePdf(text: string): Buffer {
  const payload = `%PDF-1.4\n${text}\n%%EOF`;
  return Buffer.from(payload);
}

describe('OneStep GPS — detection', () => {
  it('detects Layout A by Truck # / Month / Year in PDF bytes', () => {
    const bytes = fakePdf(
      'ACME TRUCKING LLC Truck # 7 Month Oct Year 2026\nState Roads State Miles',
    );
    expect(detectOneStepGps(bytes)).toBe(true);
  });

  it('detects Layout B by IFTA Report + Device in PDF bytes', () => {
    const bytes = fakePdf('IFTA Report\nDevice 258\nTotal Distance (mi) 500');
    expect(detectOneStepGps(bytes)).toBe(true);
  });

  it('detects by OneStep brand in PDF bytes', () => {
    const bytes = fakePdf('OneStepGPS\nSome report data');
    expect(detectOneStepGps(bytes)).toBe(true);
  });

  it('rejects non-PDF files', () => {
    expect(detectOneStepGps(Buffer.from('not a pdf'))).toBe(false);
    expect(detectOneStepGps(Buffer.from('Truck # 7 Month Oct Year 2026'))).toBe(false);
  });

  it('rejects PDFs without recognisable markers', () => {
    const bytes = fakePdf('Some random PDF content with no markers');
    expect(detectOneStepGps(bytes)).toBe(false);
  });
});

describe('OneStep GPS — parsing helpers', () => {
  // The internal parseLayoutA and parseLayoutB are not exported but are tested
  // indirectly through readOneStepGps. Here we test the detect function's byte
  // pattern matching, which is the sync entry point.

  it('does not detect when file extension is not .pdf', () => {
    const bytes = fakePdf('ACME Truck # 7 Month Oct Year 2026');
    expect(oneStepGpsImporter.detect({ name: 'report.csv', bytes })).toBe(false);
    expect(oneStepGpsImporter.detect({ name: 'report.pdf', bytes })).toBe(true);
  });
});
