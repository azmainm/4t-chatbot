import { SetMetadata } from '@nestjs/common';

export const ALWAYS_REQUIRE_SERVICE_KEY = 'alwaysRequireServiceKey';

/** Marks a route that needs the service key whatever business it names. */
export const RequireServiceKey = () =>
  SetMetadata(ALWAYS_REQUIRE_SERVICE_KEY, true);
