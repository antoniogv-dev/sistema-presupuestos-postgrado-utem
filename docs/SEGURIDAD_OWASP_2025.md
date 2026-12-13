# Seguridad de aplicación — OWASP Top 10:2025
## Alcance
Revisión estática focalizada de autenticación, sesiones, permisos de notificación y configuración HTTP del PR 27. No constituye una auditoría exhaustiva, certificación ni prueba dinámica. No se han efectuado ataques contra producción ni accedido a datos de D1. Los hallazgos de los escáneres se revisan antes de aprobar; una compilación exitosa no equivale a ausencia de vulnerabilidades.

## Hallazgos corregidos en esta etapa
- A01/A07: inicialización de cuenta administrativa desde login antes de autenticar. Se requiere verificar el secreto antes de provisionar. La cuenta existente deshabilitada o sin rol administrativo no se reactiva ni se eleva automáticamente. Cambios de acceso revocan sesiones internas. Cloudflare Access requiere su propia revocación/política.
- A01: solicitudes cruzadas de navegador: se comprueban Origin y Sec-Fetch-Site en escrituras autenticadas y login/logout. Clientes sin encabezados de navegador siguen sujetos a autenticación. Confirmar funcionamiento del dominio y proxy en staging.
- A01/A06: notificación institucional restringida a roles con facultades de escritura/revisión; acciones enumeradas. No sustituye verificación por objeto o destinatario en políticas futuras.
- A02/A05: cabeceras anti-encuadre, nosniff, referrer y permissions policy; API no-store. CSP parcial (frame-ancestors/object-src/base-uri), no política integral contra XSS. Validar cabeceras efectivas en Cloudflare.
- A04: comparación de secretos de servicio/arranque mediante hash y comparación de tiempo constante de longitud fija. PBKDF2 SHA-256 actual: 100.000 iteraciones. OWASP recomienda 600.000; pendiente benchmark en workerd y migración gradual compatible. No se modifica el costo criptográfico sin probar disponibilidad del login.
- A09/A10: login no escribe contenido de excepción ni stack en logs; conserva etapa y código. Pendiente sanitización general y alertas.

## Cobertura y tareas abiertas
| OWASP 2025 | Controles | Pendiente |
|---|---|---|
| A01 Acceso | roles, controles de mutación, pruebas | matriz completa rol/recurso, CSRF dinámico y revocación Access |
| A02 Configuración | cabeceras, CI y resguardo D1 | revisar Access/AUD, dominios, HTTPS/HSTS y bindings reales |
| A03 Cadena de suministro | npm audit, Dependabot, referencias fijas de Actions | resultados, lockfile, imágenes/rulesets fijados por digest, SBOM |
| A04 Criptografía | salt, PBKDF2, hash de sesión | incremento gradual de iteraciones y rotación de secretos |
| A05 Inyección | SQL parametrizado, Semgrep, CodeQL | resultados y pruebas XSS/validaciones de entrada |
| A06 Diseño | separación de roles, auditoría y revisiones | modelado de amenazas, límites de solicitudes y antiabuso de correo |
| A07 Autenticación | secretos, sesiones, expiración/revocación | rate limiting login, MFA/Access, pruebas de integración |
| A08 Integridad | versionamiento, controles, CI | protección de ramas y restauración verificada |
| A09 Monitoreo | auditoría, códigos de error | alertas, retención y acceso a logs, revisar errores de otras rutas |
| A10 Excepciones | manejo genérico de API | pruebas de fallos D1, transacciones y recuperación |

## Controles automatizados
`security:baseline` y `security:sql` ejecutados por quality:cloudflare. GitHub Actions: npm audit con umbral alto, Semgrep OWASP + security-audit + reglas propias (cualquier hallazgo bloquea hasta revisión), Gitleaks en historial accesible, CodeQL security-extended con puerta de severidad alta/crítica. Dependabot revisa npm y Actions semanalmente tras incorporar configuración a la rama predeterminada. Los motores externos requieren ejecución y resultados reales; no se considera aprobado un escáner sin resultado. Los rulesets de registro y versiones de herramientas deben actualizarse controladamente. El resumen no incluye valores secretos. GitHub puede exponer logs de repositorios públicos: no introducir información real ni credenciales.

## Antes de fusionar PR 27
1. En GitHub, PR 27 > Checks. Confirmar SAST, CodeQL, dependencias, secretos y Workers Builds exitosos en el mismo SHA. Revisar alertas de CodeQL en Security > Code scanning. Si GitHub no permite workflow o no lo ejecuta, ejecutar en un checkout aislado; no marcar como aprobado.
2. En Settings > Rules > Rulesets (o Branches), exigir las comprobaciones anteriores y revisión antes del merge a main. Deshabilitar bypass salvo procedimiento de contingencia. Las reglas no se cambian desde este PR. Confirmar que el despliegue Cloudflare productivo sólo ocurre desde main, después del merge protegido, y que ninguna preview enlaza la D1 productiva.
3. OWASP ZAP: usar baseline pasivo sólo contra Worker de staging aislado, con autorización y URL comprobada. Ejemplo local: `docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t https://STAGING-AUTORIZADO.example`. No ejecutar contra producción; no proporcionar datos o credenciales reales. Validar sesión y permisos con cuentas ficticias; no confundir baseline pasivo con pentest autenticado. Se deja manual para evitar escanear una URL productiva por error.
4. Revisar configuración real de rate limiting (login y notificaciones), Access/MFA y secretos. Exportar respaldo D1, ejecutar 0015 sólo en copia y verificar la aceptación del ejercicio y las regresiones. Revisar escritorio/móvil.
5. Cuando haya aprobación expresa, pasar PR de borrador a listo, revisar archivos cambiados, aprobar/merge, observar Workers Builds y validar disponibilidad. Si falla, no autorizar producción; documentar reversión. Ninguna regla se debe omitir para conseguir un check verde.

Referencias: https://owasp.org/Top10/2025/ ; https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html ; https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/configure-code-scanning/configuring-advanced-setup-for-code-scanning ; https://devguide.owasp.org/en/05-implementation/05-static-analysis/01-semgrep/ .

**Limitación de reproducibilidad:** el árbol actual no contiene package-lock.json; CI resuelve un lockfile temporal sin ejecutar scripts para auditar dependencias. Debe versionarse un lockfile generado y revisado en un entorno confiable antes de considerar reproducible la cadena de suministro y de cambiar a npm ci. La instalación en Cloudflare puede resolver versiones transitivas diferentes.
