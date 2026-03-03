const pool = require('../config/db.config');

class ProjectController {
  
  /**
   * Get project warning metrics - calculates percentage used and warning levels
   */
  static async getProjectWarnings(req, res) {
    try {
      const connection = await pool.getConnection();
      
      // Query to get all projects with their usage percentages
      // Uses business_group directly from Project_hours (single source of truth)
      const query = `
        SELECT
          ph.Project_id,
          ph.Project_name,
          ph.Hours_billed,
          ph.Hours_budget,
          ph.total_tasks,
          ph.completed_tasks,
          ph.completion_percentage,
          ph.start_date,
          ph.end_date,
          ph.timeline_percentage,
          ph.status,
          ph.business_group AS Business_Group,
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
          END as warning_level,
          CASE
            WHEN ph.Hours_budget > 0 THEN ph.Hours_budget - ph.Hours_billed
            ELSE 0
          END as hours_remaining
        FROM Project_hours ph
        WHERE (ph.has_activity IS NULL OR ph.has_activity = TRUE)
          AND (ph.is_archived IS NULL OR ph.is_archived = FALSE)
          AND (ph.is_active IS NULL OR ph.is_active = TRUE)
          AND (ph.business_group IS NULL OR ph.business_group NOT IN ('VIP', 'MAS'))
        ORDER BY usage_percentage DESC
      `;
      
      const [projects] = await connection.query(query);
      connection.release();
      
      // Calculate summary statistics
      const summary = {
        total_projects: projects.length,
        critical: projects.filter(p => p.warning_level === 'CRITICAL').length,
        danger: projects.filter(p => p.warning_level === 'DANGER').length,
        warning: projects.filter(p => p.warning_level === 'WARNING').length,
        attention: projects.filter(p => p.warning_level === 'ATTENTION').length,
        normal: projects.filter(p => p.warning_level === 'NORMAL').length
      };
      
      res.json({
        success: true,
        summary: summary,
        projects: projects,
        timestamp: new Date().toISOString()
      });
      
    } catch (error) {
      console.error('Error getting project warnings:', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }
  
  /**
   * Get projects by warning level
   */
  static async getProjectsByWarningLevel(req, res) {
    try {
      const { level } = req.params;
      const validLevels = ['CRITICAL', 'DANGER', 'WARNING', 'ATTENTION', 'NORMAL'];
      
      if (!validLevels.includes(level.toUpperCase())) {
        return res.status(400).json({
          success: false,
          error: 'Invalid warning level. Must be one of: ' + validLevels.join(', ')
        });
      }
      
      const connection = await pool.getConnection();
      
      let whereCondition = '';
      switch (level.toUpperCase()) {
        case 'CRITICAL':
          whereCondition = 'AND (Hours_billed / Hours_budget) >= 1.0';
          break;
        case 'DANGER':
          whereCondition = 'AND (Hours_billed / Hours_budget) >= 0.9 AND (Hours_billed / Hours_budget) < 1.0';
          break;
        case 'WARNING':
          whereCondition = 'AND (Hours_billed / Hours_budget) >= 0.8 AND (Hours_billed / Hours_budget) < 0.9';
          break;
        case 'ATTENTION':
          whereCondition = 'AND (Hours_billed / Hours_budget) >= 0.7 AND (Hours_billed / Hours_budget) < 0.8';
          break;
        case 'NORMAL':
          whereCondition = 'AND (Hours_billed / Hours_budget) < 0.7';
          break;
      }
      
      const query = `
        SELECT
          ph.Project_id,
          ph.Project_name,
          ph.Hours_billed,
          ph.Hours_budget,
          ph.total_tasks,
          ph.completed_tasks,
          ph.completion_percentage,
          ph.start_date,
          ph.end_date,
          ph.timeline_percentage,
          ph.status,
          ROUND((ph.Hours_billed / ph.Hours_budget) * 100, 2) as usage_percentage,
          ph.Hours_budget - ph.Hours_billed as hours_remaining
        FROM Project_hours ph
        WHERE (ph.has_activity IS NULL OR ph.has_activity = TRUE)
          AND (ph.is_archived IS NULL OR ph.is_archived = FALSE)
          AND (ph.is_active IS NULL OR ph.is_active = TRUE)
          AND (ph.business_group IS NULL OR ph.business_group NOT IN ('VIP', 'MAS'))
          ${whereCondition}
        ORDER BY usage_percentage DESC
      `;
      
      const [projects] = await connection.query(query);
      connection.release();
      
      res.json({
        success: true,
        warning_level: level.toUpperCase(),
        count: projects.length,
        projects: projects,
        timestamp: new Date().toISOString()
      });
      
    } catch (error) {
      console.error('Error getting projects by warning level:', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }
  
  /**
   * Get detailed project information
   */
  static async getProjectDetails(req, res) {
    try {
      const { projectId } = req.params;
      const connection = await pool.getConnection();
      
      const query = `
        SELECT
          ph.Project_id,
          ph.Project_name,
          ph.Hours_billed,
          ph.Hours_budget,
          ph.total_tasks,
          ph.completed_tasks,
          ph.completion_percentage,
          ph.start_date,
          ph.end_date,
          ph.timeline_percentage,
          ph.status,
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
          END as warning_level,
          CASE
            WHEN ph.Hours_budget > 0 THEN ph.Hours_budget - ph.Hours_billed
            ELSE 0
          END as hours_remaining
        FROM Project_hours ph
        WHERE ph.Project_id = ?
          AND (ph.is_archived IS NULL OR ph.is_archived = FALSE)
          AND (ph.is_active IS NULL OR ph.is_active = TRUE)
          AND (ph.business_group IS NULL OR ph.business_group NOT IN ('VIP', 'MAS'))
      `;
      
      const [projects] = await connection.query(query, [projectId]);
      connection.release();
      
      if (projects.length === 0) {
        return res.status(404).json({
          success: false,
          error: 'Project not found'
        });
      }
      
      res.json({
        success: true,
        project: projects[0],
        timestamp: new Date().toISOString()
      });
      
    } catch (error) {
      console.error('Error getting project details:', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }
  
  /**
   * Get summary dashboard statistics
   */
  static async getDashboardStats(req, res) {
    try {
      const connection = await pool.getConnection();
      
      // Get comprehensive dashboard statistics
      // Uses business_group directly from Project_hours (single source of truth)
      const statsQuery = `
        SELECT
          COUNT(*) as total_projects,
          SUM(ph.Hours_billed) as total_hours_billed,
          SUM(ph.Hours_budget) as total_hours_budgeted,
          SUM(ph.total_tasks) as total_tasks_all,
          SUM(ph.completed_tasks) as completed_tasks_all,
          ROUND(AVG(ph.completion_percentage), 2) as avg_completion_percentage,
          ROUND(AVG(CASE WHEN ph.Hours_budget > 0 THEN (ph.Hours_billed / ph.Hours_budget) * 100 ELSE 0 END), 2) as avg_usage_percentage,
          SUM(CASE WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 1.0 THEN 1 ELSE 0 END) as critical_count,
          SUM(CASE WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.9 AND (ph.Hours_billed / ph.Hours_budget) < 1.0 THEN 1 ELSE 0 END) as danger_count,
          SUM(CASE WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.8 AND (ph.Hours_billed / ph.Hours_budget) < 0.9 THEN 1 ELSE 0 END) as warning_count,
          SUM(CASE WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.7 AND (ph.Hours_billed / ph.Hours_budget) < 0.8 THEN 1 ELSE 0 END) as attention_count,
          SUM(CASE WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) < 0.7 THEN 1 ELSE 0 END) as normal_count
        FROM Project_hours ph
        WHERE (ph.has_activity IS NULL OR ph.has_activity = TRUE)
          AND (ph.is_archived IS NULL OR ph.is_archived = FALSE)
          AND (ph.is_active IS NULL OR ph.is_active = TRUE)
          AND (ph.business_group IS NULL OR ph.business_group NOT IN ('VIP', 'MAS'))
      `;
      
      const [stats] = await connection.query(statsQuery);
      
      // Get top 5 highest usage projects
      const topProjectsQuery = `
        SELECT
          ph.Project_id,
          ph.Project_name,
          ph.Hours_billed,
          ph.Hours_budget,
          ph.total_tasks,
          ph.completed_tasks,
          ph.completion_percentage,
          ph.start_date,
          ph.end_date,
          ph.timeline_percentage,
          ph.status,
          ROUND((ph.Hours_billed / ph.Hours_budget) * 100, 2) as usage_percentage,
          CASE
            WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 1.0 THEN 'CRITICAL'
            WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.9 THEN 'DANGER'
            WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.8 THEN 'WARNING'
            WHEN ph.Hours_budget > 0 AND (ph.Hours_billed / ph.Hours_budget) >= 0.7 THEN 'ATTENTION'
            ELSE 'NORMAL'
          END as warning_level
        FROM Project_hours ph
        WHERE (ph.has_activity IS NULL OR ph.has_activity = TRUE)
          AND (ph.is_archived IS NULL OR ph.is_archived = FALSE)
          AND (ph.is_active IS NULL OR ph.is_active = TRUE)
          AND (ph.business_group IS NULL OR ph.business_group NOT IN ('VIP', 'MAS'))
        ORDER BY (ph.Hours_billed / ph.Hours_budget) DESC
        LIMIT 5
      `;
      
      const [topProjects] = await connection.query(topProjectsQuery);
      connection.release();
      
      res.json({
        success: true,
        dashboard: {
          summary: stats[0],
          top_projects: topProjects,
          warning_thresholds: {
            attention: '70%',
            warning: '80%',
            danger: '90%',
            critical: '100%+'
          }
        },
        timestamp: new Date().toISOString()
      });
      
    } catch (error) {
      console.error('Error getting dashboard stats:', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }

  /**
   * Get list of all business groups
   * Uses business_group directly from Project_hours (single source of truth)
   */
  static async getBusinessGroups(req, res) {
    try {
      const connection = await pool.getConnection();

      const query = `
        SELECT DISTINCT business_group AS Business_Group
        FROM Project_hours
        WHERE business_group IS NOT NULL
          AND business_group != ''
          AND (is_archived IS NULL OR is_archived = FALSE)
        ORDER BY business_group
      `;

      const [groups] = await connection.query(query);
      connection.release();

      res.json({
        success: true,
        business_groups: groups.map(g => g.Business_Group),
        count: groups.length,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      console.error('Error getting business groups:', error);
      res.status(500).json({
        success: false,
        error: error.message
      });
    }
  }
}

module.exports = ProjectController;