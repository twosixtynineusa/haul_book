# MANUAL_TODO — Owner-only checks

> Only outstanding work requiring the owner's accounts or another computer belongs here.
> Delete completed items and record the outcome in CHANGELOG.md. Buildable work goes in ROADMAP.md.
>
> **Last reviewed:** 2026-11-14

## FuelTaxOnline acceptance

- [ ] Import converted reports from **Bellfam ELD, HOS 247, Quick E Logs, Forza ELD, Ezlogz,
  Motive** (trip report and distance summary), **Swift ELD, Vista ELD and Big Road** into the
  correct FuelTaxOnline customer. Confirm zero failures, matching state mileage, dates and
  truck/ProMiles numbers. These external acceptance checks have not been confirmed; automated
  conversion tests do not replace them. Wialon's successful real import was recorded previously.
- [ ] Verify a quarterly report and a fleet report in FuelTaxOnline: each truck stays separate,
  monthly trips retain their dates, and selecting one truck imports only its mileage. Check
  the quarter warning before using ProMiles' force-year/quarter option.
  For dateless reports, confirm the period yourself; correct Big Road Unknown mileage in the
  provider before exporting. Resolve any Motive unassigned-state warnings with the carrier.

## Windows and unattended updates

- [ ] On a Windows PC, verify the README's Git Bash and WSL 2 routes, including folders with
  spaces. Confirm `make setup`, `make up`, `make ci`, backup/restore and `make update` work.
  Also verify the `make.bat` launcher from cmd and PowerShell. These routes are documented but
  have not been verified on a Windows computer in this project.
- [ ] If the client wants automatic updates, run `make schedule-setup` on that computer.
  Verify the next scheduled run in `update.log` ends with `exit 0`. Docker must be running and
  Git authentication must work without an interactive prompt.

## Legacy cleanup (only if still present)

- [ ] Check for old `fueltax_portal_*` Docker volumes from the project rename. Remove them only
  after confirming the working data and retaining a backup. The old database was copied, but
  removal of these volumes has not been confirmed.
