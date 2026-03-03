# Mavenlink and Freshdesk Data Export Utilities

This README provides information on the available scripts and their options for exporting data from Mavenlink and Freshdesk to Excel files and a database.

## Available Scripts

### 1. Mavenlink to Excel (`mavenlink_to_excel.py`)

This script fetches time entries from Mavenlink and exports them to an Excel file. It can also upload the data directly to a database.

#### Basic Usage:
```bash
python mavenlink_to_excel.py [OPTIONS]
```

#### Options:
- `--days DAYS` - Number of days to look back for time entries (default: 14)
- `--start-date DATE` - Start date in YYYY-MM-DD format (overrides --days)
- `--end-date DATE` - End date in YYYY-MM-DD format (default: today)
- `--force-refresh` - Force refresh of reference data (users, projects, etc.)
- `--upload` - Upload data to database after creating Excel file
- `--direct-upload` - Skip Excel file creation and upload data directly to database
- `--workspace-id ID` - Specific workspace ID to retrieve time entries for
- `--workspace-name NAME` - Name or partial name of workspace to retrieve time entries for

#### Examples:
```bash
# Fetch time entries from the last 30 days
python mavenlink_to_excel.py --days 30

# Fetch time entries for a specific date range and upload to database
python mavenlink_to_excel.py --start-date 2025-02-01 --end-date 2025-02-28 --upload

# Fetch time entries for a specific workspace and directly upload to database
python mavenlink_to_excel.py --workspace-name "Technical Account Management" --direct-upload
```

### 2. Freshdesk to Excel (`freshdesk_to_excel.py`)

This script fetches tickets from Freshdesk and exports them to an Excel file. It can also upload the data to a database.

#### Basic Usage:
```bash
python freshdesk_to_excel.py [OPTIONS]
```

#### Options:
- `--all` - Fetch all tickets, not just recent updates
- `--upload` - Upload data to database after creating Excel file
- `--direct-upload` - Skip Excel file creation and upload data directly to database

#### Examples:
```bash
# Fetch recently updated tickets
python freshdesk_to_excel.py

# Fetch all tickets and upload to database


# Fetch recently updated tickets and directly upload to database
python freshdesk_to_excel.py --direct-upload
```

### 3. Upload Excel to Database (`upload_excel_to_db.py`)

This script uploads an existing Excel file to the database.

#### Basic Usage:
```bash
python upload_excel_to_db.py FILE --type TYPE
```

#### Options:
- `FILE` - Path to the Excel file to upload
- `--type` - Type of data (freshdesk or mavenlink)

#### Examples:
```bash
# Upload a Mavenlink Excel file to the database
python upload_excel_to_db.py excel_exports/mavenlink_time_entries.xlsx --type mavenlink

# Upload a Freshdesk Excel file to the database
python upload_excel_to_db.py excel_exports/freshdesk_tickets.xlsx --type freshdesk
```

## File Locations

- **Excel Exports**: All Excel files are saved in the `excel_exports` directory
- **Logs**: Log files are stored in the `logs` directory
  - Mavenlink logs: `logs/mavenlink_sync.log`
  - Freshdesk logs: `logs/freshdesk_sync.log` 
  - Database upload logs: `logs/database_upload.log`

## Database Connection

Both scripts use the database connection configuration defined in `excel_upload_functions.py`. If you need to change database settings, modify this file.

## Caching

Both scripts use caching to improve performance:
- Mavenlink cache: `mavenlink_cache.pkl`
- Freshdesk cache: `freshdesk_cache.pkl`

Use the `--force-refresh` option with `mavenlink_to_excel.py` to ignore the cache and fetch fresh data.