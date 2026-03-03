import requests
import json
import sys
from datetime import datetime

# Kantata (Mavenlink) API Configuration
API_KEY = "YOUR_KANTATA_API_KEY"
BASE_URL = "https://api.mavenlink.com/api/v1"

HEADERS = {
    "Authorization": f"Bearer {API_KEY}",
    "Accept": "application/json",
    "Content-Type": "application/json"
}

def find_project_by_name(project_name):
    """Find a project by name and return its ID"""
    try:
        url = f"{BASE_URL}/workspaces"
        params = {
            "per_page": 200,
            "include_archived": False
        }

        response = requests.get(url, headers=HEADERS, params=params)
        response.raise_for_status()

        data = response.json()

        print(f"Searching for project: '{project_name}'")

        # Search through workspaces for matching title
        if 'workspaces' in data:
            print(f"Found {len(data['workspaces'])} total projects")

            # Normalize the search term (remove extra whitespace)
            normalized_search = ' '.join(project_name.strip().split()).lower()

            # First try exact match (case-insensitive, normalized whitespace)
            for workspace_id, workspace in data['workspaces'].items():
                workspace_title = workspace.get('title', '').strip()
                normalized_title = ' '.join(workspace_title.split()).lower()
                if normalized_title == normalized_search:
                    print(f"Found exact match: {workspace_title} (ID: {workspace_id})")
                    return workspace_id

            # If no exact match, try partial match
            for workspace_id, workspace in data['workspaces'].items():
                workspace_title = workspace.get('title', '').strip()
                normalized_title = ' '.join(workspace_title.split()).lower()
                if normalized_search in normalized_title:
                    print(f"Found partial match: {workspace_title} (ID: {workspace_id})")
                    return workspace_id

            # List all projects for debugging
            print("\nAvailable projects:")
            for workspace_id, workspace in list(data['workspaces'].items())[:20]:
                print(f"  - {workspace.get('title', 'Untitled')} (ID: {workspace_id})")
            if len(data['workspaces']) > 20:
                print(f"  ... and {len(data['workspaces']) - 20} more")

        print(f"\nProject '{project_name}' not found")
        return None

    except Exception as e:
        print(f"Error finding project: {str(e)}")
        if hasattr(e, 'response') and e.response is not None:
            print(f"Response: {e.response.text}")
        return None

def get_project_tasks(project_id):
    """Get all tasks for a project"""
    try:
        url = f"{BASE_URL}/stories"
        params = {
            "workspace_id": project_id,
            "per_page": 200
        }

        response = requests.get(url, headers=HEADERS, params=params)
        response.raise_for_status()

        data = response.json()

        tasks = {}
        if 'stories' in data:
            for task_id, task in data['stories'].items():
                tasks[task_id] = task

        print(f"Retrieved {len(tasks)} tasks from project")
        return tasks

    except Exception as e:
        print(f"Error getting project tasks: {str(e)}")
        return {}

def find_parent_task_by_title(tasks, domain):
    """Find a parent task by domain name (looks for 'Domain RCTD' pattern)"""
    # Construct the parent task name: "Domain RCTD"
    parent_task_name = f"{domain.strip()} RCTD"

    # Normalize whitespace for comparison
    normalized_search = ' '.join(parent_task_name.split()).lower()

    for task_id, task in tasks.items():
        task_title = task.get('title', '').strip()
        normalized_title = ' '.join(task_title.split()).lower()

        if normalized_title == normalized_search:
            print(f"Found parent task: {task_title} (ID: {task_id})")
            return task_id, task

    return None, None

def find_user_by_name(name):
    """Find a Kantata user by full name"""
    try:
        url = f"{BASE_URL}/users"
        params = {"per_page": 200}
        response = requests.get(url, headers=HEADERS, params=params)
        response.raise_for_status()

        data = response.json()
        normalized_search = name.strip().lower()

        # Exact match first
        for user_id, user in data.get('users', {}).items():
            full_name = user.get('full_name', '').strip()
            if full_name.lower() == normalized_search:
                return user_id, full_name

        # Partial match
        for user_id, user in data.get('users', {}).items():
            full_name = user.get('full_name', '').strip()
            if normalized_search in full_name.lower():
                return user_id, full_name

        return None, None
    except:
        return None, None

def check_if_participant(workspace_id, user_id):
    """Check if a user is already a participant in the project"""
    try:
        url = f"{BASE_URL}/participations"
        params = {
            "workspace_id": workspace_id,
            "user_id": user_id,
            "per_page": 1
        }
        response = requests.get(url, headers=HEADERS, params=params)

        if response.status_code == 200:
            data = response.json()
            # Check if any participations were returned
            participations = data.get('participations', {})
            return len(participations) > 0
        return False
    except Exception as e:
        print(f"  Warning: Could not check participation status: {str(e)}")
        return False

def add_user_as_participant(workspace_id, user_id, full_name):
    """Add a user as a participant (team member) to a project"""
    try:
        url = f"{BASE_URL}/participations"
        payload = {
            "participation": {
                "workspace_id": workspace_id,
                "user_id": user_id,
                "role": "maven"  # Provider/team member role
            }
        }

        response = requests.post(url, headers=HEADERS, json=payload)
        response.raise_for_status()
        print(f"  Added '{full_name}' as project participant")
        return True
    except Exception as e:
        error_msg = str(e)
        if hasattr(e, 'response') and e.response is not None:
            try:
                error_data = e.response.json()
                if 'errors' in error_data:
                    error_msg = error_data['errors'][0].get('message', error_msg)
            except Exception:
                pass
        print(f"  Warning: Could not add '{full_name}' as participant: {error_msg}")
        return False

def set_custom_fields(story_id, task_data, workspace_id=None):
    """Set custom field values on a story/task"""
    # Custom field IDs and their types
    # Domain (900482): multi-select field - accepts text values (auto-creates/matches)
    # Customer (933078): string field - accepts text values
    # Owner (932180): multi-select field - needs choice IDs or text values

    # String-type custom fields (can set directly with text)
    STRING_FIELDS = {
        'Customer': '933078'
    }

    # Multi-select custom fields that accept text values
    MULTI_FIELDS = {
        'Domain': '900482',
        'Owner': '932180'
    }

    # Set string-type fields
    for field_name, custom_field_id in STRING_FIELDS.items():
        field_value = task_data.get(field_name)
        if field_value and field_value.strip():
            try:
                url = f"{BASE_URL}/custom_field_values"
                payload = {
                    "custom_field_value": {
                        "subject_type": "story",
                        "subject_id": story_id,
                        "custom_field_id": custom_field_id,
                        "value": field_value.strip()
                    }
                }

                response = requests.post(url, headers=HEADERS, json=payload)
                response.raise_for_status()
                print(f"  Set {field_name}: {field_value.strip()}")
            except Exception as e:
                print(f"  Warning: Could not set {field_name}: {str(e)}")

    # Set multi-select fields (Domain and Owner)
    for field_name, custom_field_id in MULTI_FIELDS.items():
        field_value = task_data.get(field_name)
        if field_value and field_value.strip():
            try:
                url = f"{BASE_URL}/custom_field_values"
                payload = {
                    "custom_field_value": {
                        "subject_type": "story",
                        "subject_id": story_id,
                        "custom_field_id": custom_field_id,
                        "value": field_value.strip()
                    }
                }

                response = requests.post(url, headers=HEADERS, json=payload)
                response.raise_for_status()
                print(f"  Set {field_name}: {field_value.strip()}")
            except Exception as e:
                print(f"  Warning: Could not set {field_name}: {str(e)}")

    # Assignee field - use story update API to assign users
    # Will auto-add user as participant if not already on the project
    assignee_name = task_data.get('Assignee')
    if assignee_name and assignee_name.strip() and workspace_id:
        user_id, full_name = find_user_by_name(assignee_name.strip())
        if user_id:
            # Check if user is a participant, if not add them
            if not check_if_participant(workspace_id, user_id):
                print(f"  User '{full_name}' is not a project participant, adding them...")
                if not add_user_as_participant(workspace_id, user_id, full_name):
                    print(f"  Warning: Could not add '{full_name}' as participant, skipping assignment")
                    # Don't return - continue with other fields if any
                else:
                    # Successfully added as participant, now assign
                    pass

            # Try to assign the user to the task
            try:
                url = f"{BASE_URL}/stories/{story_id}.json"
                payload = {
                    "story": {
                        "assignee_ids": [user_id]
                    }
                }
                response = requests.put(url, headers=HEADERS, json=payload)
                response.raise_for_status()
                print(f"  Set Assignee: {full_name}")
            except Exception as e:
                error_msg = str(e)
                if hasattr(e, 'response') and e.response is not None:
                    try:
                        error_data = e.response.json()
                        if 'errors' in error_data:
                            error_msg = error_data['errors'][0].get('message', error_msg)
                    except Exception:
                        pass
                print(f"  Warning: Could not set Assignee: {error_msg}")
        else:
            print(f"  Warning: User '{assignee_name}' not found in Kantata")

def create_subtask(project_id, parent_task_id, task_data):
    """Create a subtask under a parent task"""
    try:
        # Debug: Show available columns (only for first task)
        if not hasattr(create_subtask, '_logged_columns'):
            print(f"  CSV columns available: {list(task_data.keys())}")
            create_subtask._logged_columns = True

        url = f"{BASE_URL}/stories"

        # Build the request payload
        payload = {
            "story": {
                "workspace_id": project_id,
                "story_type": "task",
                "title": task_data.get('Title', ''),
                "parent_id": parent_task_id
            }
        }

        # Add description from Notes column
        if task_data.get('Notes'):
            payload["story"]["description"] = task_data['Notes']

        # Add optional fields if they exist
        # Add time estimate (Estimated Hours converted to minutes)
        est_hours = task_data.get('Estimated Hours')
        if est_hours:
            try:
                hours = float(est_hours)
                payload["story"]["time_estimate_in_minutes"] = int(hours * 60)
                print(f"  Adding time estimate: {hours} hours ({int(hours * 60)} minutes)")
            except (ValueError, TypeError) as e:
                print(f"  Warning: Could not parse Estimated Hours '{est_hours}': {e}")

        if task_data.get('Start Date'):
            try:
                start_date = datetime.fromisoformat(task_data['Start Date'].replace('Z', '+00:00'))
                payload["story"]["start_date"] = start_date.strftime('%Y-%m-%d')
            except:
                pass

        if task_data.get('End Date'):
            try:
                end_date = datetime.fromisoformat(task_data['End Date'].replace('Z', '+00:00'))
                payload["story"]["due_date"] = end_date.strftime('%Y-%m-%d')
            except:
                pass

        # Note: Status field may need different values, commenting out for now
        # if task_data.get('Status'):
        #     payload["story"]["state"] = task_data['Status'].lower()

        # Note: percentage_complete may not be supported, commenting out for now
        # if task_data.get("'%Done'"):
        #     try:
        #         payload["story"]["percentage_complete"] = int(float(task_data["'%Done'"]))
        #     except (ValueError, TypeError):
        #         pass

        # Note: Priority may not be supported in this format, commenting out for now
        # if task_data.get('Priority(Blank)'):
        #     payload["story"]["priority"] = task_data['Priority(Blank)']

        response = requests.post(url, headers=HEADERS, json=payload)
        response.raise_for_status()

        result = response.json()
        story_id = list(result.get('stories', {}).keys())[0] if 'stories' in result else None
        print(f"Created subtask: {task_data.get('Title', 'Untitled')} (ID: {story_id})")

        # Set custom fields: Domain, Owner, Customer, Assignee
        if story_id:
            set_custom_fields(story_id, task_data, workspace_id=project_id)

        return result

    except Exception as e:
        print(f"Error creating subtask '{task_data.get('Title', 'Untitled')}': {str(e)}")
        if hasattr(e, 'response') and e.response is not None:
            print(f"Response: {e.response.text}")
        return None

def process_csv_data(project_name, csv_data):
    """Process CSV data and create tasks in Kantata"""
    print(f"\n=== Starting Kantata Task Creation ===")
    print(f"Project: {project_name}")
    print(f"Total tasks to create: {len(csv_data)}\n")

    # Find the project
    project_id = find_project_by_name(project_name)
    if not project_id:
        return {
            "success": False,
            "error": f"Project '{project_name}' not found",
            "created": 0,
            "failed": 0
        }

    # Get all existing tasks in the project
    existing_tasks = get_project_tasks(project_id)
    if not existing_tasks:
        return {
            "success": False,
            "error": "No tasks found in project. Please create parent tasks first.",
            "created": 0,
            "failed": 0
        }

    # Process each CSV row
    created = 0
    failed = 0
    failed_tasks = []

    for row in csv_data:
        domain = row.get('Domain', '').strip()

        if not domain:
            print(f"Skipping row - no domain specified: {row.get('Title', 'Untitled')}")
            failed += 1
            failed_tasks.append({
                "title": row.get('Title', 'Untitled'),
                "reason": "No domain specified"
            })
            continue

        # Find the parent task by domain (looks for "Domain RCTD" pattern)
        parent_task_id, parent_task = find_parent_task_by_title(existing_tasks, domain)

        if not parent_task_id:
            print(f"Parent task '{domain} RCTD' not found for: {row.get('Title', 'Untitled')}")
            failed += 1
            failed_tasks.append({
                "title": row.get('Title', 'Untitled'),
                "reason": f"Parent task '{domain} RCTD' not found"
            })
            continue

        # Create the subtask
        result = create_subtask(project_id, parent_task_id, row)

        if result:
            created += 1
        else:
            failed += 1
            failed_tasks.append({
                "title": row.get('Title', 'Untitled'),
                "reason": "API error"
            })

    print(f"\n=== Summary ===")
    print(f"Successfully created: {created}")
    print(f"Failed: {failed}")

    if failed_tasks:
        print("\nFailed tasks:")
        for task in failed_tasks:
            print(f"  - {task['title']}: {task['reason']}")

    return {
        "success": True,
        "created": created,
        "failed": failed,
        "failed_tasks": failed_tasks
    }

if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: python kantata_api.py <project_name> <csv_json_data>")
        sys.exit(1)

    project_name = sys.argv[1]
    csv_data = json.loads(sys.argv[2])

    result = process_csv_data(project_name, csv_data)
    print(json.dumps(result))
