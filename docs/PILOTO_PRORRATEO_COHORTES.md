# Piloto de consolidación por cohorte (sin despliegue)
## Alcance
La ruta /consolidado-programa es una vista complementaria de trabajo. Puede seleccionar un programa explícitamente, incluir borradores o restringir la simulación a presupuestos aprobados. No altera ningún presupuesto, su estado, la auditoría ni el consolidado oficial existente. El archivo JSON conserva el plan de gastos y una firma de las revisiones y montos consultados; si cambian los originales, debe volver a formularse el plan. No se guarda en D1. No se selecciona automáticamente un doctorado ni se importan cohortes reales.

## Regla
Cada gasto tiene un identificador propio y un período. Se vinculan las partidas originales y se seleccionan las cohortes que efectivamente se benefician. Las partidas de origen se retiran una única vez de la vista complementaria. Luego se asigna el monto base en partes iguales, con residuo por ID estable. Dos gastos de la misma categoría conservan identidad separada. Los costos no seleccionados se mantienen sin cambios. El flujo anual y Excel comparten el mismo resultado. Las partidas semestrales recurrentes se desglosan por semestre; las partidas anuales y únicas conservan la lógica anual existente.

La identidad de cohorte en este piloto es programa + año + semestre de inicio. Si hay varios registros, se elige el más actualizado y se muestran los excluidos para revisión. Si en el futuro un programa tiene dos cohortes genuinamente distintas con idéntico inicio, deberá incorporarse un identificador de cohorte formal antes de oficializar el cálculo.

## Pendiente antes de uso oficial
Validar el modelo de costos con el responsable del programa. La base histórica no tiene una entidad de gasto compartido con identidad y participantes explícitos. Para sustituir la normalización histórica de producción se requiere persistir el plan, sus revisiones, autorización y auditoría; diseñar una migración aditiva, comprobarla contra una copia de D1, y aprobar el mecanismo de publicación. Este piloto no intenta inferir gastos compartidos de los registros antiguos. La importación de los archivos históricos sigue usando el proceso existente y requiere revisión de montos y origen; todavía no se conserva el binario original en D1.

## Validación previa al PR
1. Confirmar en Cloudflare Workers & Pages > sistema-presupuestos-postgrado-utem > Settings > Builds la rama de producción, builds de ramas distintas y comando de despliegue. No actualizar ramas si existe riesgo de producción.
2. En entorno Node 22 y npm 10, instalar dependencias y ejecutar npm run db:generate, npm run quality:cloudflare, npm run build, npm run test:e2e con D1 de pruebas y usuarios ficticios.
3. Abrir el presupuesto en escritorio y móvil. Verificar las cuatro pestañas, la conservación de cambios sin guardar y la edición de todos los modos de cobro. Revisar las tablas de costos, la conciliación semestral/anual/ciclo y los permisos.
4. Simular cuatro cohortes ficticias, un gasto de 1.000.000, dos participantes y 1.000.003 para residuo. Comparar Excel individual y consolidado contra la pantalla. Probar recuperación JSON con revisiones distintas.
5. No ejecutar npm run deploy ni db:migrations:apply. No hacer merge hasta la revisión y autorización de Antonio.
