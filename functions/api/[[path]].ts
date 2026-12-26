import { errorResponse, HttpError, SECURITY_HEADERS } from '../_lib/http';

// Unknown public API paths return a JSON 404 instead of falling through to the homepage.
export const onRequest: PagesFunction = async () =>
  errorResponse(new HttpError(404, 'not_found', 'Not found.'), crypto.randomUUID(), { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' });
