const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');
const { recordAuditLog } = require('../utils/auditLogger');

const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Resolves a user's active branch assignments.
 * Users with 'owner' or 'billingAdmin' role automatically receive access to all active branches.
 */
async function resolveUserBranches(userId) {
  const rolesResult = await db.query(
    `
    SELECT 
      ubr.branch_id, 
      b.name as branch_name, 
      b.code as branch_code, 
      ubr.role,
      COALESCE(r.name, ubr.role) as role_name,
      COALESCE(r.permissions, '[]'::jsonb) as permissions
    FROM user_branch_roles ubr
    JOIN branches b ON b.id = ubr.branch_id
    LEFT JOIN roles r ON r.id = ubr.role
    WHERE ubr.user_id = $1 AND b.is_active = true
    ORDER BY b.name ASC
    `,
    [userId]
  );

  const assigned = rolesResult.rows;
  const globalEntry =
    assigned.find((r) => r.role === 'owner') ||
    assigned.find((r) => r.role === 'billingAdmin');

  if (!globalEntry) {
    return assigned;
  }

  const allBranchesRes = await db.query(
    'SELECT id as branch_id, name as branch_name, code as branch_code FROM branches WHERE is_active = true ORDER BY name ASC'
  );
  const byBranchId = new Map(assigned.map((r) => [r.branch_id, r]));

  return allBranchesRes.rows.map((b) => {
    const existing = byBranchId.get(b.branch_id);
    if (existing) return existing;
    return {
      branch_id: b.branch_id,
      branch_name: b.branch_name,
      branch_code: b.branch_code,
      role: globalEntry.role,
      role_name: globalEntry.role_name,
      permissions: globalEntry.permissions,
    };
  });
}

/**
 * POST /api/auth/login
 * Body: { username, pin }
 */
async function login(req, res, next) {
  try {
    const { username, pin } = req.body;

    if (!username || !pin) {
      return res.status(400).json({
        success: false,
        error: 'Username and 4-digit numeric PIN are required',
      });
    }

    const pinStr = String(pin).trim();
    if (!/^\d{4}$/.test(pinStr)) {
      return res.status(400).json({
        success: false,
        error: 'PIN must be exactly 4 digits',
      });
    }

    // Lookup user
    const userResult = await db.query(
      `
      SELECT id, username, pin_hash, failed_attempts, locked_until, is_active
      FROM users
      WHERE LOWER(username) = LOWER($1)
      `,
      [username.trim()]
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({
        success: false,
        error: 'Invalid username or PIN',
      });
    }

    const user = userResult.rows[0];

    // Check account active status
    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        error: 'Account is deactivated. Contact an administrator.',
      });
    }

    // Check account lockout status
    const now = new Date();
    if (user.locked_until && new Date(user.locked_until) > now) {
      const remainingMs = new Date(user.locked_until).getTime() - now.getTime();
      const remainingMins = Math.ceil(remainingMs / (60 * 1000));
      return res.status(423).json({
        success: false,
        error: `Account is locked due to ${LOCKOUT_THRESHOLD} consecutive failed attempts. Try again in ${remainingMins} minute(s).`,
        locked_until: user.locked_until,
      });
    }

    // Verify PIN with bcrypt
    const isMatch = await bcrypt.compare(pinStr, user.pin_hash);

    if (!isMatch) {
      const newFailedAttempts = (user.failed_attempts || 0) + 1;
      let newLockUntil = null;

      if (newFailedAttempts >= LOCKOUT_THRESHOLD) {
        newLockUntil = new Date(Date.now() + LOCKOUT_DURATION_MS);
      }

      await db.query(
        `
        UPDATE users
        SET failed_attempts = $1, locked_until = $2
        WHERE id = $3
        `,
        [newFailedAttempts, newLockUntil, user.id]
      );

      // Record failed attempt audit log
      await recordAuditLog({
        actorId: user.id,
        action: newLockUntil ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_FAILED_PIN',
        entityType: 'users',
        entityId: user.id,
        diffs: {
          failed_attempts: newFailedAttempts,
          locked: !!newLockUntil,
        },
        ipAddress: req.ip,
      });

      if (newLockUntil) {
        return res.status(423).json({
          success: false,
          error: `Too many invalid attempts. Account has been locked for 15 minutes.`,
          locked_until: newLockUntil,
        });
      }

      return res.status(401).json({
        success: false,
        error: 'Invalid username or PIN',
        remainingAttempts: LOCKOUT_THRESHOLD - newFailedAttempts,
      });
    }

    // PIN is correct: reset lockout counters
    await db.query(
      `
      UPDATE users
      SET failed_attempts = 0, locked_until = NULL
      WHERE id = $1
      `,
      [user.id]
    );

    // Fetch branches and roles assigned to this user (all active branches for owner / billingAdmin)
    const userBranches = await resolveUserBranches(user.id);

    // Generate JWT
    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
      },
      config.jwtSecret,
      { expiresIn: config.jwtExpiresIn }
    );

    // Audit log successful login
    await recordAuditLog({
      actorId: user.id,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'users',
      entityId: user.id,
      diffs: { username: user.username },
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      token,
      user: {
        id: user.id,
        username: user.username,
      },
      branches: userBranches,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/auth/me
 * Returns current authenticated user and their branch roles
 */
async function getCurrentUser(req, res, next) {
  try {
    const userResult = await db.query(
      `
      SELECT id, username, is_active, created_at
      FROM users
      WHERE id = $1
      `,
      [req.user.id]
    );

    if (userResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const userBranches = await resolveUserBranches(req.user.id);

    return res.status(200).json({
      success: true,
      user: userResult.rows[0],
      branches: userBranches,
    });
  } catch (err) {
    next(err);
  }
}

async function expandGlobalBranchRoles(client, rolesToAssign) {
  if (!Array.isArray(rolesToAssign) || rolesToAssign.length === 0) return rolesToAssign;
  const globalRole = rolesToAssign.find((r) => r.role === 'owner' || r.role === 'billingAdmin')?.role;
  if (!globalRole) return rolesToAssign;

  const branchesRes = await client.query('SELECT id FROM branches WHERE is_active = true');
  const existingBranchIds = new Set(rolesToAssign.map((r) => r.branch_id));
  const expanded = [...rolesToAssign];
  for (const b of branchesRes.rows) {
    if (!existingBranchIds.has(b.id)) {
      expanded.push({ branch_id: b.id, role: globalRole });
    }
  }
  return expanded;
}

/**
 * POST /api/auth/users
 * Admin endpoint: Create a new user with PIN and initial branch roles
 */
async function createUser(req, res, next) {
  try {
    const { username, pin, branch_roles } = req.body;

    if (!username || !pin) {
      return res.status(400).json({
        success: false,
        error: 'username and 4-digit numeric PIN are required',
      });
    }

    const pinStr = String(pin).trim();
    if (!/^\d{4}$/.test(pinStr)) {
      return res.status(400).json({
        success: false,
        error: 'PIN must be exactly 4 numeric digits',
      });
    }

    const pinHash = await bcrypt.hash(pinStr, 10);

    const rolesToAssign = Array.isArray(branch_roles) && branch_roles.length > 0
      ? branch_roles
      : req.body.branch_id && req.body.role
      ? [{ branch_id: req.body.branch_id, role: req.body.role }]
      : [];

    const result = await db.withTransaction(async (client) => {
      const userRes = await client.query(
        `
        INSERT INTO users (id, username, pin_hash, is_active)
        VALUES (gen_random_uuid(), $1, $2, true)
        RETURNING id, username, is_active, created_at
        `,
        [username.trim(), pinHash]
      );

      const newUser = userRes.rows[0];

      const expandedRoles = await expandGlobalBranchRoles(client, rolesToAssign);
      if (expandedRoles.length > 0) {
        for (const br of expandedRoles) {
          if (br.branch_id && br.role) {
            await client.query(
              `
              INSERT INTO user_branch_roles (id, user_id, branch_id, role)
              VALUES (gen_random_uuid(), $1, $2, $3)
              ON CONFLICT (user_id, branch_id, role) DO NOTHING
              `,
              [newUser.id, br.branch_id, br.role]
            );
          }
        }
      }

      await recordAuditLog(
        {
          actorId: req.user.id,
          action: 'USER_CREATED',
          entityType: 'users',
          entityId: newUser.id,
          diffs: { username: newUser.username, branch_roles: rolesToAssign },
          ipAddress: req.ip,
        },
        client
      );

      const userFullRes = await client.query(`
        SELECT 
          u.id, 
          u.username, 
          u.is_active, 
          u.failed_attempts,
          u.locked_until,
          u.created_at,
          COALESCE(
            json_agg(
              json_build_object(
                'id', ubr.id,
                'branch_id', ubr.branch_id,
                'branch_name', b.name,
                'branch_code', b.code,
                'role', ubr.role
              )
            ) FILTER (WHERE ubr.id IS NOT NULL),
            '[]'::json
          ) as branch_roles
        FROM users u
        LEFT JOIN user_branch_roles ubr ON ubr.user_id = u.id
        LEFT JOIN branches b ON b.id = ubr.branch_id AND b.is_active = true
        WHERE u.id = $1
        GROUP BY u.id
      `, [newUser.id]);

      return userFullRes.rows[0];
    }, { actorId: req.user.id });

    return res.status(201).json({
      success: true,
      user: result,
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        success: false,
        error: 'Username already exists',
      });
    }
    next(err);
  }
}

/**
 * POST /api/auth/reset-pin
 * Admin endpoint: Reset a user's PIN and unlock their account
 */
async function resetUserPin(req, res, next) {
  try {
    const { userId, newPin } = req.body;

    if (!userId || !newPin) {
      return res.status(400).json({
        success: false,
        error: 'userId and newPin are required',
      });
    }

    const pinStr = String(newPin).trim();
    if (!/^\d{4}$/.test(pinStr)) {
      return res.status(400).json({
        success: false,
        error: 'newPin must be exactly 4 digits',
      });
    }

    const pinHash = await bcrypt.hash(pinStr, 10);

    const updateRes = await db.query(
      `
      UPDATE users
      SET pin_hash = $1, failed_attempts = 0, locked_until = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = $2
      RETURNING id, username
      `,
      [pinHash, userId]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    await recordAuditLog({
      actorId: req.user.id,
      action: 'USER_PIN_RESET',
      entityType: 'users',
      entityId: userId,
      diffs: { unlocked: true },
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: `PIN reset successfully for user "${updateRes.rows[0].username}". Account unlocked.`,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/auth/users
 * Admin endpoint: List all users with their branch roles
 */
async function listUsers(req, res, next) {
  try {
    const result = await db.query(`
      SELECT 
        u.id, 
        u.username, 
        u.is_active, 
        u.failed_attempts,
        u.locked_until,
        u.created_at,
        u.updated_at,
        COALESCE(
          json_agg(
            json_build_object(
              'id', ubr.id,
              'branch_id', ubr.branch_id,
              'branch_name', b.name,
              'branch_code', b.code,
              'role', ubr.role,
              'role_name', COALESCE(r.name, ubr.role)
            )
          ) FILTER (WHERE ubr.id IS NOT NULL),
          '[]'::json
        ) as branch_roles
      FROM users u
      LEFT JOIN user_branch_roles ubr ON ubr.user_id = u.id
      LEFT JOIN branches b ON b.id = ubr.branch_id AND b.is_active = true
      LEFT JOIN roles r ON r.id = ubr.role
      GROUP BY u.id
      ORDER BY u.created_at ASC
    `);

    return res.status(200).json({
      success: true,
      data: result.rows,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/auth/branches
 * List all active operating branches
 */
async function listBranches(req, res, next) {
  try {
    const result = await db.query(
      'SELECT id, name, code, is_active FROM branches WHERE is_active = true ORDER BY name ASC'
    );
    return res.status(200).json({
      success: true,
      data: result.rows,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/auth/users/:id
 * Admin endpoint: Update a user's username, active status, PIN, and/or branch roles
 */
async function updateUser(req, res, next) {
  try {
    const { id } = req.params;
    const { username, is_active, pin, branch_roles, branch_id, role } = req.body;

    const result = await db.withTransaction(async (client) => {
      const existingRes = await client.query('SELECT id, username, is_active FROM users WHERE id = $1', [id]);
      if (existingRes.rows.length === 0) {
        const err = new Error('User not found');
        err.statusCode = 404;
        throw err;
      }

      const updates = [];
      const values = [];
      let valIdx = 1;

      if (username && username.trim()) {
        updates.push(`username = $${valIdx++}`);
        values.push(username.trim());
      }
      if (typeof is_active === 'boolean') {
        updates.push(`is_active = $${valIdx++}`);
        values.push(is_active);
      }
      if (pin) {
        const pinStr = String(pin).trim();
        if (!/^\d{4}$/.test(pinStr)) {
          const err = new Error('PIN must be exactly 4 numeric digits');
          err.statusCode = 400;
          throw err;
        }
        const pinHash = await bcrypt.hash(pinStr, 10);
        updates.push(`pin_hash = $${valIdx++}`);
        values.push(pinHash);
        updates.push(`failed_attempts = 0`);
        updates.push(`locked_until = NULL`);
      }

      if (updates.length > 0) {
        updates.push(`updated_at = CURRENT_TIMESTAMP`);
        values.push(id);
        await client.query(
          `UPDATE users SET ${updates.join(', ')} WHERE id = $${valIdx}`,
          values
        );
      }

      // Handle branch roles assignment
      let rolesToAssign = null;
      if (Array.isArray(branch_roles)) {
        rolesToAssign = branch_roles;
      } else if (branch_id && role) {
        rolesToAssign = [{ branch_id, role }];
      }

      if (rolesToAssign !== null) {
        const expandedRoles = await expandGlobalBranchRoles(client, rolesToAssign);
        await client.query('DELETE FROM user_branch_roles WHERE user_id = $1', [id]);
        for (const br of expandedRoles) {
          if (br.branch_id && br.role) {
            await client.query(
              `
              INSERT INTO user_branch_roles (id, user_id, branch_id, role)
              VALUES (gen_random_uuid(), $1, $2, $3)
              ON CONFLICT (user_id, branch_id, role) DO NOTHING
              `,
              [id, br.branch_id, br.role]
            );
          }
        }
      }

      await recordAuditLog(
        {
          actorId: req.user.id,
          action: 'USER_UPDATED',
          entityType: 'users',
          entityId: id,
          diffs: { username, is_active, branch_roles: rolesToAssign },
          ipAddress: req.ip,
        },
        client
      );

      const updatedUserRes = await client.query(`
        SELECT 
          u.id, 
          u.username, 
          u.is_active, 
          u.failed_attempts,
          u.locked_until,
          u.created_at,
          u.updated_at,
          COALESCE(
            json_agg(
              json_build_object(
                'id', ubr.id,
                'branch_id', ubr.branch_id,
                'branch_name', b.name,
                'branch_code', b.code,
                'role', ubr.role
              )
            ) FILTER (WHERE ubr.id IS NOT NULL),
            '[]'::json
          ) as branch_roles
        FROM users u
        LEFT JOIN user_branch_roles ubr ON ubr.user_id = u.id
        LEFT JOIN branches b ON b.id = ubr.branch_id AND b.is_active = true
        WHERE u.id = $1
        GROUP BY u.id
      `, [id]);

      return updatedUserRes.rows[0];
    }, { actorId: req.user.id });

    return res.status(200).json({
      success: true,
      user: result,
      message: 'User updated successfully',
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, error: err.message });
    }
    if (err.code === '23505') {
      return res.status(409).json({ success: false, error: 'Username already exists' });
    }
    next(err);
  }
}

/**
 * DELETE /api/auth/users/:id
 * Admin endpoint: Deactivate a user account
 */
async function deleteUser(req, res, next) {
  try {
    const { id } = req.params;

    if (id === req.user.id) {
      return res.status(400).json({
        success: false,
        error: 'Cannot deactivate your own active session account',
      });
    }

    const result = await db.query(
      `
      UPDATE users
      SET is_active = false, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
      RETURNING id, username, is_active
      `,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    await recordAuditLog({
      actorId: req.user.id,
      action: 'USER_DEACTIVATED',
      entityType: 'users',
      entityId: id,
      diffs: { is_active: false },
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: `User "${result.rows[0].username}" deactivated successfully.`,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/auth/roles
 * Lists all system & custom roles with active user counts and permissions
 */
async function listRoles(req, res, next) {
  try {
    const result = await db.query(`
      SELECT 
        r.id,
        r.name,
        r.description,
        r.is_system,
        r.permissions,
        r.created_at,
        r.updated_at,
        COUNT(DISTINCT ubr.user_id)::int as user_count
      FROM roles r
      LEFT JOIN user_branch_roles ubr ON ubr.role = r.id
      GROUP BY r.id
      ORDER BY r.is_system DESC, r.name ASC
    `);

    return res.status(200).json({
      success: true,
      data: result.rows,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/auth/permissions
 * Returns catalog of all supported module permission definitions
 */
async function listPermissions(req, res, next) {
  try {
    const { ALL_PERMISSIONS } = require('../db/initRbac');
    return res.status(200).json({
      success: true,
      data: ALL_PERMISSIONS,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/auth/roles
 * Create a new custom role with granular permissions
 */
async function createRole(req, res, next) {
  try {
    const { id, name, description, permissions } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: 'Role name is required' });
    }

    // Generate unique slug for custom role
    const rawSlug = id && id.trim()
      ? id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_')
      : name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');

    const roleId = rawSlug.startsWith('custom_') ? rawSlug : `custom_${rawSlug}`;

    const existingRes = await db.query('SELECT id FROM roles WHERE id = $1', [roleId]);
    if (existingRes.rows.length > 0) {
      return res.status(409).json({ success: false, error: `Role identifier "${roleId}" already exists.` });
    }

    const perms = Array.isArray(permissions) ? permissions : [];

    const insertRes = await db.query(
      `
      INSERT INTO roles (id, name, description, is_system, permissions)
      VALUES ($1, $2, $3, false, $4)
      RETURNING *
      `,
      [roleId, name.trim(), description ? description.trim() : null, JSON.stringify(perms)]
    );

    const newRole = insertRes.rows[0];

    await recordAuditLog({
      actorId: req.user.id,
      branchId: req.branchId,
      action: 'ROLE_CREATED',
      entityType: 'roles',
      entityId: null,
      diffs: { role: newRole },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      data: newRole,
      message: `Role "${newRole.name}" created successfully.`,
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, error: 'A role with this ID or name already exists.' });
    }
    next(err);
  }
}

/**
 * PUT /api/auth/roles/:id
 * Update role name, description, or assigned permissions
 */
async function updateRole(req, res, next) {
  try {
    const { id } = req.params;
    const { name, description, permissions } = req.body;

    const existingRes = await db.query('SELECT * FROM roles WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Role not found' });
    }

    const currentRole = existingRes.rows[0];

    // For system role 'owner', permissions must remain '*'
    let resolvedPerms = permissions !== undefined ? permissions : currentRole.permissions;
    if (currentRole.id === 'owner') {
      resolvedPerms = ['*'];
    }

    const updateRes = await db.query(
      `
      UPDATE roles
      SET
        name = COALESCE($1::text, name),
        description = CASE WHEN $2::text IS NOT NULL THEN $2::text ELSE description END,
        permissions = $3,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $4
      RETURNING *
      `,
      [
        name ? name.trim() : null,
        description !== undefined ? description : null,
        JSON.stringify(resolvedPerms),
        id,
      ]
    );

    const updatedRole = updateRes.rows[0];

    await recordAuditLog({
      actorId: req.user.id,
      branchId: req.branchId,
      action: 'ROLE_UPDATED',
      entityType: 'roles',
      entityId: null,
      diffs: { old: currentRole, new: updatedRole },
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      data: updatedRole,
      message: `Role "${updatedRole.name}" updated successfully.`,
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, error: 'A role with this name already exists.' });
    }
    next(err);
  }
}

/**
 * DELETE /api/auth/roles/:id
 * Delete a custom role (blocked for system roles or roles currently in use)
 */
async function deleteRole(req, res, next) {
  try {
    const { id } = req.params;

    const existingRes = await db.query('SELECT * FROM roles WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Role not found' });
    }

    const role = existingRes.rows[0];

    if (role.is_system) {
      return res.status(403).json({
        success: false,
        error: `System role "${role.name}" is built-in and cannot be deleted.`,
      });
    }

    // Check if any users are currently assigned to this role
    const inUseRes = await db.query(
      'SELECT COUNT(*)::int as count FROM user_branch_roles WHERE role = $1',
      [id]
    );

    if (inUseRes.rows[0].count > 0) {
      return res.status(409).json({
        success: false,
        error: `Cannot delete role "${role.name}": ${inUseRes.rows[0].count} user assignment(s) are currently using this role. Reassign them first.`,
      });
    }

    await db.query('DELETE FROM roles WHERE id = $1', [id]);

    await recordAuditLog({
      actorId: req.user.id,
      branchId: req.branchId,
      action: 'ROLE_DELETED',
      entityType: 'roles',
      entityId: null,
      diffs: { deletedRole: role },
      ipAddress: req.ip,
    });

    return res.status(200).json({
      success: true,
      message: `Custom role "${role.name}" deleted successfully.`,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  login,
  getCurrentUser,
  createUser,
  resetUserPin,
  listUsers,
  listBranches,
  updateUser,
  deleteUser,
  listRoles,
  listPermissions,
  createRole,
  updateRole,
  deleteRole,
};

