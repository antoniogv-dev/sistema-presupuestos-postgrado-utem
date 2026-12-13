import {readdirSync,readFileSync} from "node:fs";
import {join} from "node:path";
const dir=process.argv[2];
const sarifs=readdirSync(dir).filter(name=>name.endsWith(".sarif"));
if(!sarifs.length)throw new Error("CodeQL no produjo SARIF: no se puede declarar aprobación.");
let count=0,blocking=0;
for(const name of sarifs){const sarif=JSON.parse(readFileSync(join(dir,name),"utf8"));for(const run of sarif.runs??[]){const rules=new Map();for(const tool of [run.tool?.driver,...(run.tool?.extensions??[])])for(const rule of tool?.rules??[])rules.set(rule.id,rule);
for(const result of run.results??[]){count++;const rule=rules.get(result.ruleId);const severity=Number(rule?.properties?.["security-severity"]);if((Number.isFinite(severity)&&severity>=7)||result.level==="error"){blocking++;const id=String(result.ruleId??"unknown").replace(/[^a-zA-Z0-9_./-]/g,"_");console.log("Regla bloqueante: "+id+"; severidad: "+(Number.isFinite(severity)?severity:"error"));const loc=result.locations?.[0]?.physicalLocation;const path=String(loc?.artifactLocation?.uri??"").replace(/[^a-zA-Z0-9_./%\-]/g,"_");console.log("Ubicación de revisión: "+path+":"+Number(loc?.region?.startLine??0));}}}}
console.log("CodeQL: "+count+" hallazgos, "+blocking+" bloqueantes.");
if(blocking)process.exit(1);
