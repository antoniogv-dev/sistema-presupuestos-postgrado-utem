import {readFileSync} from "node:fs";
function read(p){try{return JSON.parse(readFileSync(p,"utf8"));}catch{return null;}}
const [npm,semgrep]=process.argv.slice(2).map(read);
console.log("## Resumen de seguridad (sin valores secretos)");
console.log("### Dependencias");
if(npm?.metadata?.vulnerabilities){for(const [level,count] of Object.entries(npm.metadata.vulnerabilities))console.log("- "+level+": "+count);}
else console.log("Informe no disponible; revisar ejecución.");
for(const [name,entry] of Object.entries(npm?.vulnerabilities??{}))if(["high","critical"].includes(entry.severity)){
 const clean=v=>String(v??"").replace(/[^a-zA-Z0-9_@./<>=~^|*+ -]/g,"_").slice(0,220);
 const fix=entry.fixAvailable;
 console.log("- Dependencia bloqueante: "+clean(name)+" ("+clean(entry.severity)+"); rango: "+clean(entry.range)+"; corrección: "+(typeof fix==="object"&&fix!==null?clean(fix.name)+" "+clean(fix.version)+"; cambio mayor: "+Boolean(fix.isSemVerMajor):String(Boolean(fix))));
 for(const via of entry.via??[])if(typeof via==="object"&&via!==null)console.log("  Aviso: "+clean(via.source)+"; rango: "+clean(via.range));
}
console.log("### SAST");
if(semgrep?.results){console.log("- Hallazgos: "+semgrep.results.length);console.log("- Errores de análisis: "+(semgrep.errors?.length??0));const counts=new Map();for(const r of semgrep.results){const k=r.check_id;counts.set(k,(counts.get(k)??0)+1);}for(const [rule,count] of counts)console.log("- "+String(rule).replace(/[^a-zA-Z0-9_.-]/g,"_")+": "+count);}
else console.log("Informe no disponible; revisar ejecución.");
console.log("Los detalles deben revisarse en un entorno autorizado. No se publica código vulnerable ni secretos.");
