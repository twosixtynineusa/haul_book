# README screenshot provenance

Captured 2026-11-14 from the actual Haul Book UI, using only fictional demo records.
No working database was restored, modified or renamed to produce these images.

| Image | Screen |
|---|---|
| dashboard.jpg | Fleet import selection and trip preview, before saving |
| companies.jpg | Three fictional companies and five trucks |
| reports.jpg | ACME TRUCKING LLC, October 2026, state mileage and download filters |
| history.jpg | Five fictional truck conversions |

## Reproduce

1. Run `make setup` if the development images/dependency volumes have not been prepared.
2. Run `make demo-up`. The isolated UI is at `http://localhost:13100`; the API is at port 13000.
   This reseeds only `haulbook_readme_demo`. It uses separate file/build volumes and Redis DB 14,
   with no worker. The working app at port 3100 and its database are not screenshot sources.
3. Open Companies, Reports and History in that demo UI. On Reports choose ACME TRUCKING LLC and
   the complete month October 1–31, 2026. Wait until company/trip data is loaded before capture.
4. For Dashboard, upload the fictional fixture
   `apps/api/test/fixtures/1794000000-trip_reports_detail_by_vehicle.csv`. Choose X Y Z FREIGHT LLC,
   link source Volvo 7 to saved truck 201 and source 31 to truck 202. Capture the preview without
   saving another copy of the report.
5. Save actual browser screenshots as JPEGs under this folder and visually inspect each image.
   Check names, contact information and file names; only fictional data may appear.
6. Run `make demo-down` after capture. It stops/removes the demo app containers only; demo
   database and volumes remain for future captures. No customer source files are mounted there.

Stop the demo before `make down`, `make rebuild` or `make ci`; its app containers share the
development dependency volumes while running, although data and build-output volumes are separate.

The fixture names, truck labels, mileage and contact addresses are made up. Demo contacts use
reserved `example.com` email addresses. These screenshots should be regenerated when the UI changes.
