# Scribes and Shifts are imported from spreadsheets; exports go to CSV or a new Google Sheet

Refines ADR 0003: Roster still never connects to Humanity. Scribes and future Shifts come in from a CSV file, an Excel workbook (.xlsx) or a Google Sheet, on the Import and export page. Columns are mapped (pre-filled from common header names, including Humanity's exports, and remembered per layout), a dry-run preview lists every row's outcome, and only then does Import write. Imports only add: blanks are filled, existing details are never overwritten, a Shift Roster already has (same Provider and start) is left alone, and Shifts for Scribes Roster doesn't know are held back.

Ale first got a Humanity-specific import and a weekly "Compare with Humanity" check, then asked (2026-12-17) to drop both in favour of general CSV, Excel and Google Sheets imports. Excel files are read in the browser without a library (an .xlsx is a zip of XML); a Google Sheet is read by the API with the existing read-only Sheets scope.

Columns whose header looks like patient information, notes or comments are never read, even if mapped (ADR 0004).

Exports are CSV downloads or a new Google Sheet. Creating a Sheet needs the `drive.file` scope, which only reaches files Roster itself creates, so Ale reconnects Google once (Settings). The full data export (one CSV per table in a zip) leaves out sessions, Google tokens and booking-link secrets.
