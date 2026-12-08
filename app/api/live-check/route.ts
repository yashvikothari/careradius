import { handleLiveCheck } from "../../../src/server/handler";

export async function POST(request: Request): Promise<Response> {
  return handleLiveCheck(request);
}
