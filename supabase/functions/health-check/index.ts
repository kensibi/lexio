import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { corsResponse, jsonResponse } from "../_shared/cors.ts";

serve((req) => {
  if (req.method === "OPTIONS") return corsResponse();
  return jsonResponse({ status: "ok", ts: new Date().toISOString() });
});
