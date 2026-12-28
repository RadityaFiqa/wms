-- Let WAREHOUSE_ADMIN manage the users of their own warehouse (scoping is enforced in UserService)
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", MIN(p."id")
FROM "Role" r
JOIN "Permission" p ON p."subject" = 'User' AND p."action" IN ('create', 'update') AND p."conditions" IS NULL
WHERE r."name" = 'WAREHOUSE_ADMIN'
GROUP BY r."id", p."action"
ON CONFLICT DO NOTHING;
