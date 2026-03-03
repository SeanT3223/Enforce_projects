#!/usr/bin/env python3
"""
Kantata Bulk Financial Permissions Updater

This script updates specified users to have "edit_financials" access level
on all Kantata projects they are participants in.

Usage:
  python update_financial_permissions.py                    # Dry run (shows what would change)
  python update_financial_permissions.py --apply            # Actually apply changes
  python update_financial_permissions.py --user "John Doe"  # Add a specific user (dry run)
  python update_financial_permissions.py --apply --user "John Doe"  # Add and apply

Access Levels Available:
  - admin: Full project admin access
  - edit_financials: Can edit financial data
  - view_financials: Can view financial data (read-only)
  - edit_tasks: Can edit tasks
  - view_tasks: Can view tasks (read-only)
  - edit_time_and_expenses: Can edit time/expenses
  - view_time_and_expenses: Can view time/expenses (read-only)
"""

import requests
import json
import argparse
from datetime import datetime

# Kantata (Mavenlink) API Configuration
API_KEY = "YOUR_KANTATA_API_KEY"
BASE_URL = "https://api.mavenlink.com/api/v1"

HEADERS = {
    "Authorization": f"Bearer {API_KEY}",
    "Accept": "application/json",
    "Content-Type": "application/json"
}

# =============================================================================
# CONFIGURE USERS HERE - Add the full names of users who should have
# "edit_financials" access on all projects
# =============================================================================
USERS_TO_UPDATE = [
    "Mick Ange",
    "Paisley Luna",
    "Matthew Bradley",
    "Jack Woodward",
    "Chris Richmond",
    "Bridget Tharp",
    "Summer Campbell",
]

# The access level to set (change if you want a different permission level)
TARGET_ACCESS_LEVEL = "edit_financials"

# =============================================================================

def get_all_users():
    """Fetch all users from Kantata"""
    print("Fetching all users from Kantata...")
    all_users = {}
    page = 1

    while True:
        url = f"{BASE_URL}/users"
        params = {"per_page": 200, "page": page}

        response = requests.get(url, headers=HEADERS, params=params)
        response.raise_for_status()

        data = response.json()
        users = data.get('users', {})

        if not users:
            break

        all_users.update(users)

        # Check if there are more pages
        if len(users) < 200:
            break
        page += 1

    print(f"  Found {len(all_users)} total users")
    return all_users

def find_user_ids_by_names(users, names_to_find):
    """Find user IDs for the specified names"""
    user_map = {}  # name -> {id, full_name}

    for name in names_to_find:
        normalized_search = name.strip().lower()

        for user_id, user in users.items():
            full_name = user.get('full_name', '').strip()
            if full_name.lower() == normalized_search:
                user_map[name] = {'id': user_id, 'full_name': full_name}
                break

        if name not in user_map:
            print(f"  WARNING: User '{name}' not found in Kantata")

    return user_map

def get_all_workspaces():
    """Fetch all active workspaces (projects) from Kantata"""
    print("Fetching all projects from Kantata...")
    all_workspaces = {}
    page = 1

    while True:
        url = f"{BASE_URL}/workspaces"
        params = {
            "per_page": 200,
            "page": page,
            "include_archived": False
        }

        response = requests.get(url, headers=HEADERS, params=params)
        response.raise_for_status()

        data = response.json()
        workspaces = data.get('workspaces', {})

        if not workspaces:
            break

        all_workspaces.update(workspaces)

        if len(workspaces) < 200:
            break
        page += 1

    print(f"  Found {len(all_workspaces)} active projects")
    return all_workspaces

def get_participations_for_workspace(workspace_id):
    """Get all participations for a specific workspace"""
    all_participations = {}
    page = 1

    while True:
        url = f"{BASE_URL}/participations"
        params = {
            "workspace_id": workspace_id,
            "per_page": 200,
            "page": page
        }

        response = requests.get(url, headers=HEADERS, params=params)
        response.raise_for_status()

        data = response.json()
        participations = data.get('participations', {})

        if not participations:
            break

        all_participations.update(participations)

        if len(participations) < 200:
            break
        page += 1

    return all_participations

def update_participation_access_level(participation_id, access_level):
    """Update a participation's access level"""
    url = f"{BASE_URL}/participations/{participation_id}"
    payload = {
        "participation": {
            "access_level": access_level
        }
    }

    response = requests.put(url, headers=HEADERS, json=payload)
    response.raise_for_status()
    return response.json()

def main():
    parser = argparse.ArgumentParser(description='Update Kantata financial permissions in bulk')
    parser.add_argument('--apply', action='store_true',
                        help='Actually apply changes (default is dry run)')
    parser.add_argument('--user', type=str, action='append',
                        help='Add a user to update (can be used multiple times)')
    parser.add_argument('--access-level', type=str, default=TARGET_ACCESS_LEVEL,
                        help=f'Access level to set (default: {TARGET_ACCESS_LEVEL})')

    args = parser.parse_args()

    # Combine users from config and command line
    users_to_update = list(USERS_TO_UPDATE)
    if args.user:
        users_to_update.extend(args.user)

    if not users_to_update:
        print("ERROR: No users specified!")
        print("\nYou can specify users by:")
        print("  1. Editing USERS_TO_UPDATE list in this script")
        print("  2. Using --user 'Full Name' argument (can use multiple times)")
        print("\nExample:")
        print("  python update_financial_permissions.py --user 'John Doe' --user 'Jane Smith'")
        return 1

    access_level = args.access_level
    dry_run = not args.apply

    print("=" * 60)
    print("Kantata Bulk Financial Permissions Updater")
    print("=" * 60)
    print(f"Mode: {'DRY RUN (no changes will be made)' if dry_run else 'APPLY CHANGES'}")
    print(f"Target access level: {access_level}")
    print(f"Users to update: {', '.join(users_to_update)}")
    print("=" * 60)
    print()

    # Get all users and find the ones we want
    all_users = get_all_users()
    user_map = find_user_ids_by_names(all_users, users_to_update)

    if not user_map:
        print("\nERROR: None of the specified users were found in Kantata!")
        return 1

    print(f"\nFound {len(user_map)} of {len(users_to_update)} users:")
    for name, info in user_map.items():
        print(f"  - {info['full_name']} (ID: {info['id']})")

    # Get target user IDs
    target_user_ids = set(info['id'] for info in user_map.values())

    # Get all workspaces
    print()
    workspaces = get_all_workspaces()

    # Track changes
    changes_needed = []
    already_correct = []
    not_participant = []
    errors = []

    print(f"\nScanning {len(workspaces)} projects for participations...")
    print("-" * 60)

    for workspace_id, workspace in workspaces.items():
        workspace_title = workspace.get('title', 'Untitled')

        # Get participations for this workspace
        participations = get_participations_for_workspace(workspace_id)

        for part_id, participation in participations.items():
            user_id = participation.get('user_id')

            if str(user_id) in target_user_ids or user_id in target_user_ids:
                current_access = participation.get('access_level', 'unknown')
                user_name = next((info['full_name'] for info in user_map.values()
                                  if str(info['id']) == str(user_id)), 'Unknown')

                if current_access == access_level:
                    already_correct.append({
                        'workspace': workspace_title,
                        'user': user_name,
                        'access_level': current_access
                    })
                else:
                    changes_needed.append({
                        'participation_id': part_id,
                        'workspace_id': workspace_id,
                        'workspace': workspace_title,
                        'user': user_name,
                        'user_id': user_id,
                        'current_access': current_access,
                        'new_access': access_level
                    })

    # Report findings
    print()
    print("=" * 60)
    print("SCAN RESULTS")
    print("=" * 60)

    if already_correct:
        print(f"\n[OK] Already have '{access_level}' access ({len(already_correct)}):")
        for item in already_correct[:10]:
            print(f"  - {item['user']} on '{item['workspace']}'")
        if len(already_correct) > 10:
            print(f"  ... and {len(already_correct) - 10} more")

    if changes_needed:
        print(f"\n[UPDATE] Need to update ({len(changes_needed)}):")
        for item in changes_needed:
            print(f"  - {item['user']} on '{item['workspace']}': {item['current_access']} --> {item['new_access']}")

    if not changes_needed:
        print("\n[OK] No changes needed! All specified users already have the correct access level.")
        return 0

    # Apply changes if not dry run
    if dry_run:
        print("\n" + "=" * 60)
        print("DRY RUN COMPLETE - No changes were made")
        print(f"Run with --apply to update {len(changes_needed)} participation(s)")
        print("=" * 60)
    else:
        print("\n" + "=" * 60)
        print("APPLYING CHANGES")
        print("=" * 60)

        success_count = 0
        error_count = 0

        for change in changes_needed:
            try:
                print(f"Updating {change['user']} on '{change['workspace']}'...", end=" ")
                update_participation_access_level(change['participation_id'], change['new_access'])
                print("[OK]")
                success_count += 1
            except Exception as e:
                print(f"[FAILED] Error: {str(e)}")
                error_count += 1

        print()
        print("=" * 60)
        print("UPDATE COMPLETE")
        print(f"  Successfully updated: {success_count}")
        print(f"  Errors: {error_count}")
        print("=" * 60)

    return 0

if __name__ == "__main__":
    exit(main())
