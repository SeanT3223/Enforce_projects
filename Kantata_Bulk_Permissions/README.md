# Kantata Bulk Permissions Updater

This script updates specified users to have "edit_financials" (or other) access level on all Kantata projects they are participants in.

## Usage

### Dry Run (Preview Changes)
```bash
# Using command line arguments
python update_financial_permissions.py --user "John Doe" --user "Jane Smith"

# Or edit USERS_TO_UPDATE in the script, then run:
python update_financial_permissions.py
```

### Apply Changes
```bash
# Add --apply flag to actually make changes
python update_financial_permissions.py --user "John Doe" --apply
```

### Different Access Levels
```bash
# Set a different access level (default is edit_financials)
python update_financial_permissions.py --user "John Doe" --access-level admin --apply
```

## Available Access Levels

| Level | Description |
|-------|-------------|
| `admin` | Full project admin access |
| `edit_financials` | Can edit financial data |
| `view_financials` | Can view financial data (read-only) |
| `edit_tasks` | Can edit tasks |
| `view_tasks` | Can view tasks (read-only) |
| `edit_time_and_expenses` | Can edit time/expenses |
| `view_time_and_expenses` | Can view time/expenses (read-only) |

## Configuration

You can either:
1. Pass users via command line with `--user "Full Name"` (can use multiple times)
2. Edit the `USERS_TO_UPDATE` list in the script directly

## Notes

- The script only updates projects where the user is already a participant
- It will NOT add users to projects they're not on
- Always run without `--apply` first to preview changes
- The API key is shared with OTD_Project_creator
