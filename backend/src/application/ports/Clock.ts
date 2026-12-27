/** The current instant, behind a port so use cases can be tested at fixed times (London dates, clock changes). */
export interface Clock {
  now(): Date;
}
