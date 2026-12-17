# Humanity cutover reads CSV exports; exports go to CSV or a new Google Sheet

Refines ADR 0003. Roster still never connects to Humanity. To cut over, Ale downloads Humanity's Staff and Shifts exports as CSV and imports them on the Import and export page: columns are mapped (pre-filled from Humanity's usual header names, remembered per file layout), a dry-run preview lists every row's outcome, and only then does Import write. Imports only add: blanks are filled, existing details are never overwritten, a Shift Roster already has (same Provider and start) is left alone, and Shifts for Scribes Roster doesn't know are held back. While both systems run, the Parallel-Run Check compares a Humanity Shifts export with Roster for a date range and stores nothing. Ale chose to build against Humanity's standard columns with a mapping step instead of a sample file (2026-12-17).

Columns whose header looks like patient information, notes or comments are never read, even if mapped (ADR 0004).

Exports are CSV downloads or a new Google Sheet. Creating a Sheet needs the `drive.file` scope, which only reaches files Roster itself creates, so Ale reconnects Google once (Settings). The full data export (one CSV per table in a zip) leaves out sessions, Google tokens and booking-link secrets.
