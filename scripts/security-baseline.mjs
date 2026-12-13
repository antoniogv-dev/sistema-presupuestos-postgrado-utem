import {readFile} from "node:fs/promises";
const get=p=>readFile(p,"utf8");
const [auth,login,logout,admin,notification,next]=await Promise.all(["lib/auth/api-access.ts","app/api/auth/login/route.ts","app/api/auth/logout/route.ts","app/api/admin/users/route.ts","app/api/notifications/email/route.ts","next.config.ts"].map(get));
const checks=[
 ["Protección de escritura en API",auth.includes("assertTrustedWriteRequest(request)")],
 ["Protección de login y logout",login.includes("isTrustedWriteRequest(request)")&&logout.includes("isTrustedWriteRequest(request)")],
 ["Inicialización sólo tras verificar secreto",login.includes("await matchesSecret(input.password, bootstrapPassword)")&&login.indexOf("await matchesSecret(input.password, bootstrapPassword)")<login.indexOf("await ensureBootstrapAdministrator(input.email)")],
 ["Cuenta deshabilitada no se reactiva",auth.includes("existing && (!existing.active")],
 ["Revocación de sesiones ante cambios de acceso",(admin.match(/DELETE FROM "UserSession"/g)??[]).length>=2],
 ["Notificación con roles autorizados",notification.includes("hasAnyAccess(identity,")],
 ["Cabeceras contra encuadre y caché",next.includes("frame-ancestors")&&next.includes("nosniff")&&next.includes("private, no-store")],
];
for(const [label,pass] of checks)console.log((pass?"OK":"FALLO")+": "+label);
if(checks.some(([,pass])=>!pass))process.exit(1);
