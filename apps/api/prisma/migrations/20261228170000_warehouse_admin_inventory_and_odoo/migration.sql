-- WAREHOUSE_ADMIN was meant to manage Inventory, but the seed referenced a permission that does not exist.
-- It also manages the Odoo accounts of its own warehouse (scoping is enforced in OdooController).
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", MIN(p."id")
FROM "Role" r
JOIN "Permission" p ON p."conditions" IS NULL AND (
  (p."subject" = 'Inventory' AND p."action" IN ('create', 'read', 'update', 'delete'))
  OR (p."subject" = 'OdooAccount' AND p."action" IN ('create', 'read', 'update'))
)
WHERE r."name" = 'WAREHOUSE_ADMIN'
GROUP BY r."id", p."subject", p."action"
ON CONFLICT DO NOTHING;
