// Avoid remote production D1 migrations from Workers Builds on non-production branches.
const branch = process.env.WORKERS_CI_BRANCH;
if (process.env.WORKERS_CI === "1" && branch !== "main") {
  console.error("Despliegue productivo bloqueado: esta rama sólo admite compilación y pruebas aisladas. No se ejecutarán migraciones remotas.");
  process.exit(1);
}
