import { describe, expect, it } from "vitest";
import { isTrustedWriteRequest, assertTrustedWriteRequest } from "@/lib/auth/request-security";
import { matchesSecret } from "@/lib/auth/password";
describe("Protecciones HTTP y secretos",()=>{
  const req=(method:string,headers:Record<string,string>={})=>new Request("https://test.example/api/budgets",{method,headers});
  it("permite lectura y escritura del mismo origen",()=>{
    expect(isTrustedWriteRequest(req("GET",{origin:"https://other.example"}))).toBe(true);
    expect(isTrustedWriteRequest(req("POST",{origin:"https://test.example","sec-fetch-site":"same-origin"}))).toBe(true);
  });
  it("bloquea orígenes cruzados, nulos y subdominios hermanos",()=>{
    for(const origin of ["https://other.example","null","https://sibling.example"]){
      expect(isTrustedWriteRequest(req("POST",{origin}))).toBe(false);
      expect(()=>assertTrustedWriteRequest(req("DELETE",{origin}))).toThrow("FORBIDDEN");
    }
    expect(isTrustedWriteRequest(req("PATCH",{"sec-fetch-site":"cross-site"}))).toBe(false);
    expect(isTrustedWriteRequest(req("PUT",{"sec-fetch-site":"same-site"}))).toBe(false);
  });
  it("preserva clientes de servicio sin encabezados de navegador",()=>expect(isTrustedWriteRequest(req("POST"))).toBe(true));
  it("compara secretos sin aceptar variaciones",async()=>{
    expect(await matchesSecret("valor-ficticio","valor-ficticio")).toBe(true);
    expect(await matchesSecret("valor-ficticio","otro-valor")).toBe(false);
  });
});
