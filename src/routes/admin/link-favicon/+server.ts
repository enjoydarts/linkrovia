import { handleDestinationFavicon } from '$lib/server/links/destination-favicon';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handleDestinationFavicon;
