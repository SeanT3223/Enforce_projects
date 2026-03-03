import os
import mysql.connector
import logging
import json
from slack_sdk import WebClient
from slack_sdk.errors import SlackApiError
from datetime import datetime, time
import argparse

# Set up logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
    filename='project_warning_monitor.log'
)
logger = logging.getLogger(__name__)

# Database connection parameters
DB_SERVER = 'YOUR_DB_HOST'
DB_NAME = 'Enforce_Analytics'
DB_USERNAME = 'YOUR_DB_USER'
DB_PASSWORD = 'YOUR_DB_PASSWORD'

# Slack configuration
SLACK_TOKEN = 'YOUR_SLACK_BOT_TOKEN'
SLACK_CHANNEL = 'early-warning'

# State file to track previously sent notifications
STATE_FILE = 'project_warning_state.json'

def connect_to_database():
    """Establish connection to the MySQL database."""
    try:
        conn = mysql.connector.connect(
            host=DB_SERVER,
            database=DB_NAME,
            user=DB_USERNAME,
            password=DB_PASSWORD,
            buffered=True,
            ssl_disabled=False,
            connection_timeout=60,
            autocommit=False
        )
        
        if conn.is_connected():
            logger.info(f"Connected to MySQL Database: {conn.database}")
            return conn
    except Exception as e:
        logger.error(f"Database connection error: {e}")
        raise

def get_project_warnings():
    """Query the database for project warning information."""
    conn = connect_to_database()
    cursor = conn.cursor(dictionary=True)
    
    try:
        query = """
        SELECT
            ph.Project_id,
            ph.Project_name,
            ph.Hours_billed,
            ph.Hours_budget,
            CASE
                WHEN ph.Hours_budget > 0 THEN ROUND((ph.Hours_billed / ph.Hours_budget) * 100, 2)
                ELSE NULL
            END as usage_percentage,
            CASE
                WHEN ph.Hours_budget <= 0 OR ph.Hours_budget IS NULL THEN 'REQUIRES_ESTIMATES'
                WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 1.0 THEN 'CRITICAL'
                WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.9 THEN 'DANGER'
                WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.8 THEN 'WARNING'
                WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.7 THEN 'ATTENTION'
                ELSE 'NORMAL'
            END as warning_level
        FROM Project_hours ph
        WHERE ph.Hours_billed > 0
            AND ph.is_archived = 0
            AND ph.Project_id NOT IN (
                SELECT DISTINCT mt.Project_id
                FROM Mavenlink_Tasks mt
                WHERE TRIM(mt.Business_Group) IN ('VIP', 'MAS')
            )
        ORDER BY usage_percentage DESC
        """
        cursor.execute(query)
        
        projects = cursor.fetchall()
        return projects
        
    except Exception as e:
        logger.error(f"Database query error: {e}")
        raise
    finally:
        cursor.close()
        conn.close()

def send_slack_message(project_name, message):
    """Send a message to the specified Slack channel."""
    client = WebClient(token=SLACK_TOKEN)
    try:
        response = client.chat_postMessage(
            channel=SLACK_CHANNEL,
            text=message
        )
        logger.info(f"Message sent for project {project_name}: {message}")
        return response
    except SlackApiError as e:
        logger.error(f"Error sending message to Slack: {e}")
        raise

def load_state():
    """Load the previous state from the state file."""
    if os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE, 'r') as f:
                return json.load(f)
        except Exception as e:
            logger.error(f"Error loading state file: {e}")
            return {}
    return {}

def save_state(state):
    """Save the current state to the state file."""
    try:
        with open(STATE_FILE, 'w') as f:
            json.dump(state, f, indent=2)
    except Exception as e:
        logger.error(f"Error saving state file: {e}")

def get_warning_message(project_name, old_level, new_level, usage_percentage):
    """Generate appropriate warning message based on tier change."""
    
    # Define tier hierarchy for comparison
    tier_hierarchy = {
        'NORMAL': 0,
        'ATTENTION': 1,
        'WARNING': 2,
        'DANGER': 3,
        'CRITICAL': 4,
        'REQUIRES_ESTIMATES': 5  # Special case
    }
    
    # Define emojis and messages for each level
    level_info = {
        'CRITICAL': {'emoji': '🚨', 'color': 'CRITICAL', 'description': 'has EXCEEDED its budget'},
        'DANGER': {'emoji': '🔴', 'color': 'DANGER', 'description': 'is approaching budget limit'},
        'WARNING': {'emoji': '🟠', 'color': 'WARNING', 'description': 'is at warning level'},
        'ATTENTION': {'emoji': '🟡', 'color': 'ATTENTION', 'description': 'requires attention'},
        'NORMAL': {'emoji': '✅', 'color': 'NORMAL', 'description': 'is within safe limits'},
        'REQUIRES_ESTIMATES': {'emoji': '📊', 'color': 'REQUIRES_ESTIMATES', 'description': 'needs budget estimates'}
    }
    
    new_info = level_info.get(new_level, {'emoji': '❓', 'color': 'UNKNOWN', 'description': 'status unknown'})
    
    if new_level == 'REQUIRES_ESTIMATES':
        message = f"{new_info['emoji']} PROJECT ALERT: *{project_name}* {new_info['description']} - has billed hours but no budget set!"
    else:
        percentage_text = f" ({usage_percentage}% of budget)" if usage_percentage else ""
        message = f"{new_info['emoji']} PROJECT ALERT: *{project_name}* has moved from {old_level} to *{new_level}* status{percentage_text} - {new_info['description']}"
    
    # Add urgency for critical situations
    if new_level == 'CRITICAL':
        message = f"<!here> {message} :rotating_light:"
    elif new_level == 'DANGER':
        message = f"<!here> {message}"
    
    return message

def send_daily_summary():
    """Send a daily summary of all projects to Slack."""
    try:
        projects = get_project_warnings()
        
        if not projects:
            logger.info("No projects found for daily summary")
            return
        
        # Count projects by warning level
        summary_counts = {
            'CRITICAL': 0,
            'DANGER': 0,
            'WARNING': 0,
            'ATTENTION': 0,
            'NORMAL': 0,
            'REQUIRES_ESTIMATES': 0
        }
        
        critical_projects = []
        danger_projects = []
        warning_projects = []
        
        for project in projects:
            level = project['warning_level']
            summary_counts[level] += 1
            
            # Collect high-priority projects for detailed listing
            if level == 'CRITICAL':
                critical_projects.append({
                    'name': project['Project_name'],
                    'usage': project['usage_percentage']
                })
            elif level == 'DANGER':
                danger_projects.append({
                    'name': project['Project_name'],
                    'usage': project['usage_percentage']
                })
            elif level == 'WARNING':
                warning_projects.append({
                    'name': project['Project_name'],
                    'usage': project['usage_percentage']
                })
        
        # Build summary message
        total_projects = len(projects)
        current_date = datetime.now().strftime("%B %d, %Y")
        
        summary_message = f"""📊 *Daily Project Status Summary - {current_date}*

🔍 *Overview:*
• Total Projects: *{total_projects}*
• 🚨 Critical: *{summary_counts['CRITICAL']}* (100%+ budget used)
• 🔴 Danger: *{summary_counts['DANGER']}* (90-99% budget used)
• 🟠 Warning: *{summary_counts['WARNING']}* (80-89% budget used)
• 🟡 Attention: *{summary_counts['ATTENTION']}* (70-79% budget used)
• ✅ Normal: *{summary_counts['NORMAL']}* (<70% budget used)
• 📊 Requires Estimates: *{summary_counts['REQUIRES_ESTIMATES']}*

"""

        # Add detailed critical projects if any
        if critical_projects:
            summary_message += "🚨 *CRITICAL Projects (Immediate Attention Required):*\n"
            for project in critical_projects[:10]:  # Limit to top 10
                usage_text = f" ({project['usage']:.1f}%)" if project['usage'] else ""
                summary_message += f"   • {project['name']}{usage_text}\n"
            if len(critical_projects) > 10:
                summary_message += f"   • ... and {len(critical_projects) - 10} more critical projects\n"
            summary_message += "\n"
        
        # Add detailed danger projects if any
        if danger_projects:
            summary_message += "🔴 *DANGER Projects (Close Monitoring Required):*\n"
            for project in danger_projects[:5]:  # Limit to top 5
                usage_text = f" ({project['usage']:.1f}%)" if project['usage'] else ""
                summary_message += f"   • {project['name']}{usage_text}\n"
            if len(danger_projects) > 5:
                summary_message += f"   • ... and {len(danger_projects) - 5} more danger projects\n"
            summary_message += "\n"
        
        # Add footer
        summary_message += f"📈 *Trends & Recommendations:*\n"
        if critical_projects:
            summary_message += f"⚠️  {len(critical_projects)} projects have exceeded budget - immediate action recommended\n"
        if danger_projects:
            summary_message += f"🔥  {len(danger_projects)} projects approaching budget limits - close monitoring needed\n"
        if summary_counts['REQUIRES_ESTIMATES'] > 0:
            summary_message += f"📊  {summary_counts['REQUIRES_ESTIMATES']} projects need budget estimates for proper tracking\n"
        
        if not critical_projects and not danger_projects:
            summary_message += "✅ All projects are within acceptable budget ranges\n"
        
        summary_message += f"\n_Generated by Early Warning System at {datetime.now().strftime('%I:%M %p')}_"
        
        # Send the summary
        send_slack_message("DAILY_SUMMARY", summary_message)
        logger.info(f"Daily summary sent: {total_projects} projects processed")
        
    except Exception as e:
        logger.error(f"Error in send_daily_summary: {e}")
        try:
            error_message = f"🚨 Daily Summary Error: {str(e)}"
            send_slack_message("SYSTEM", error_message)
        except:
            pass

def check_and_notify():
    """Check project warnings and send notifications for tier changes."""
    try:
        # Load previous state
        previous_state = load_state()
        current_state = {}
        
        projects = get_project_warnings()
        
        for project in projects:
            project_id = str(project['Project_id'])
            project_name = project['Project_name']
            warning_level = project['warning_level']
            usage_percentage = project['usage_percentage']
            
            # Store current state
            current_state[project_id] = {
                'project_name': project_name,
                'warning_level': warning_level,
                'usage_percentage': usage_percentage,
                'last_checked': datetime.now().isoformat()
            }
            
            # Get previous warning level (if any)
            previous_project = previous_state.get(project_id, {})
            previous_level = previous_project.get('warning_level', None)
            
            # Check if warning level has changed
            if previous_level and previous_level != warning_level:
                message = get_warning_message(project_name, previous_level, warning_level, usage_percentage)
                send_slack_message(project_name, message)
                logger.info(f"Tier change detected for {project_name}: {previous_level} -> {warning_level}")
            
            # For new projects (first time seeing them), only notify if they're in a concerning state
            elif not previous_level and warning_level in ['CRITICAL', 'DANGER']:
                message = get_warning_message(project_name, 'NEW', warning_level, usage_percentage)
                send_slack_message(project_name, message)
                logger.info(f"New project in concerning state: {project_name} - {warning_level}")
        
        # Save current state for next run
        save_state(current_state)
        logger.info(f"Processed {len(projects)} projects for warning level changes")
                
    except Exception as e:
        logger.error(f"Error in check_and_notify: {e}")
        raise

def main():
    """Main function to execute the script."""
    parser = argparse.ArgumentParser(description='Project Warning Slack Bot')
    parser.add_argument('--mode', choices=['changes', 'summary', 'both'], default='changes',
                        help='Mode to run: changes (default), summary, or both')
    
    args = parser.parse_args()
    
    try:
        if args.mode in ['changes', 'both']:
            logger.info("Starting project warning change monitoring")
            check_and_notify()
            logger.info("Project warning change monitoring completed successfully")
        
        if args.mode in ['summary', 'both']:
            logger.info("Starting daily summary generation")
            send_daily_summary()
            logger.info("Daily summary completed successfully")
            
    except Exception as e:
        logger.error(f"Script execution failed: {e}")
        # Optionally send error notification to Slack
        try:
            error_message = f"🚨 Project Warning Monitor Error: {str(e)}"
            send_slack_message("SYSTEM", error_message)
        except:
            pass  # Don't let Slack errors prevent logging

if __name__ == "__main__":
    main()