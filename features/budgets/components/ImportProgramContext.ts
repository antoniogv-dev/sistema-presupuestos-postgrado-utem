"use client";
import { createContext } from "react";
export const ImportProgramContext=createContext<{programId:string;costCenter?:string|null;onImported:()=>void}|null>(null);
