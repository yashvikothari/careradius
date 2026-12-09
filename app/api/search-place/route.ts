import { methodNotAllowed, searchPlaceGet } from "../../../src/server/search-place";

// Next.js route files may only export HTTP method handlers and route config,
// so the testable helpers live in src/server/search-place.
export async function GET(req: Request): Promise<Response> {
  return searchPlaceGet(req);
}

export async function POST(): Promise<Response> {
  return methodNotAllowed();
}

export async function PUT(): Promise<Response> {
  return methodNotAllowed();
}

export async function PATCH(): Promise<Response> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<Response> {
  return methodNotAllowed();
}
