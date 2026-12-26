/**
 * Strict typing for all valid court IDs across all providers.
 * 
 * Court IDs are used to reference courts in DynamoDB user preferences.
 * These must match the 'id' field in COURT_CONFIGS.
 */

// ---------------------------------------------------------------------------
// Better.org.uk Court IDs
// ---------------------------------------------------------------------------

/**
 * Valid Better.org.uk court activity slugs.
 * These match the activitySlug in the Better API URLs.
 */
export const BETTER_COURT_IDS = [
  "highbury-tennis",
  "tennis-court-outdoor",
  "tufnell-park-tennis",
] as const;

export type BetterCourtId = typeof BETTER_COURT_IDS[number];

// ---------------------------------------------------------------------------
// ClubSpark Court IDs
// ---------------------------------------------------------------------------

/**
 * Valid ClubSpark venue identifiers.
 * These match the venue slug in ClubSpark API URLs.
 * 
 * Comprehensive list of London park tennis venues using the ClubSpark booking system.
 * Organized by London borough/region.
 * 
 * NOTE: This is a work-in-progress enumeration. Additional venues may exist.
 */
export const CLUBSPARK_COURT_IDS = [
  // Central London - Royal Parks
  "hyde-park-tennis",
  "regent-park-tennis",

  // North London - Camden
  "parliament-hill-fields-tennis",
  "waterlow-park-tennis",
  "golders-hill-park",

  // North London - Haringey
  "finsbury-park-tennis",
  "downhills-park",
  "bruce-castle-park",
  "or-tambo-recreation-ground",

  // North London - Waltham Forest
  "lloyd-park-walthamstow",
  "aveling-park",

  // East London - Newham
  "west-ham-park",

  // North London - Brent
  "queens-park-tennis",
  "gladstone-park-tennis",
  "chelmsford-square",

  // North London - Barnet
  "hendon-park",
  "childs-hill-park",

  // North London - Enfield (Tennis in Enfield)
  "albany-park-enfield",
  "arnos-park",
  "broomfield-park",
  "bush-hill-park",
  "craig-park",
  "durants-park",
  "enfield-town-park",
  "firs-farm-recreation-ground",
  "grovelands-recreation-ground",
  "hazelwood-rec",
  "jubilee-park-enfield",
  "north-enfield-rec",
  "oakwood-park",
  "ponders-end-recreation-ground",
  "pymmes-park",

  // East London - Redbridge (Tennis in Redbridge)
  "valentines-park",
  "clayhall-park",
  "ray-park",
  "seven-kings-park",
  "south-park-redbridge",
  "barley-lane-rec",
  "barkingside-park",
  "goodmayes-park",
  "loxford-park",
  "elmhurst-gardens",

  // East London - Tower Hamlets
  "victoria-park-tennis",
  "mile-end-park-tennis",
  "king-edward-memorial-park-tennis",

  // East London - Greenwich
  "maryon-park-tennis",
  "blackheath-tennis",
  "bostall-gardens-tennis",
  "plumstead-common-tennis",

  // East London - Barking & Dagenham
  "barking-park",
  "mayesbrook-park",
  "parsloes-park",
  "valence-park",
  "central-park-dagenham",

  // South London - Lambeth (Tennis In Lambeth)
  "brockwell-park-tennis",
  "clapham-common-tennis",
  "streatham-common-tennis",
  "tooting-bec-common-tennis",
  "myatts-fields-park-tennis",
  "geraldine-mary-harmsworth",

  // South London - Wandsworth
  "battersea-park-tennis",
  "tooting-common-tennis",
  "wandsworth-common-tennis",
  "king-georges-park",
  "barn-elms-sports-centre-tennis",

  // South London - Merton (Tennis In Merton)
  "wimbledon-park-tennis",
  "cottenham-park",
  "joseph-hood-recreation-ground",
  "dundonald-recreation-ground",
  "tamworth-recreation-ground",
  "holland-garden",
  "john-innes-park",
  "morden-park",
  "sir-joseph-hood-memorial-playing-fields",
  "nursery-road-playing-fields-tennis",

  // South London - Southwark (Tennis In Southwark)
  "burgess-park-tennis",
  "belair-park-tennis",

  // South London - Lewisham
  "ladywell-fields",
  "hilly-fields-lewisham",
  "mountsfield-park",

  // West London - Hammersmith & Fulham
  "holland-park-tennis",
  "bishops-park-tennis",
  "eel-brook-common-tennis",
  "ravenscourt-park",

  // West London - Ealing
  "gunnersbury-park",
  "lammas-park",
  "pitshanger-park",

  // West London - Hounslow
  "hanworth-park",
  "crane-park",
  "lampton-park",

  // West London - Richmond upon Thames
  "carlisle-park-richmond",
  "palewell-common",
  "sheen-common",
  "cambridge-gardens-richmond",
  "king-georges-field-richmond",
  "old-deer-park",
  "moor-mead-recreation-ground",
  "kings-field-richmond",

  // West London - Hillingdon (Tennis in Hillingdon)
  "rosedale-park",
  "northwood-rec-ground",
  "hillingdon-court-park",
  "eastcote-house-gardens",
  "high-street-park-uxbridge",
  "warren-park",
  "swakeleys-park",
  "lake-farm-country-park",
  "botwell-green",
  "manor-farm",

  // South West London - Kingston upon Thames
  "beverley-park",
  "alexandra-rec-ground",
  "kingston-road-rec-ground",

  // South West London - Sutton
  "manor-park-sutton",
  "rose-hill-park",
  "ruskin-gardens",
  "benhill-rec-ground",

  // North West London - Harrow
  "byron-rec-ground",
  "cassiobury-park",
  "headstone-manor-park",

  // South East London - Bexley
  "danson-park",
  "sidcup-place",
  "foots-cray-meadows",

  // South East London - Bromley
  "kelsey-park",
  "priory-gardens",
  "queens-gardens-bromley",

  // South East London - Croydon
  "park-hill-rec-ground",
  "purley-beeches-park",
  "biggin-woods",
  "coulsdon-memorial-park",
  "trumble-gardens",
  "upper-norwood-rec-ground",
  "ashburton-park",
  "shirley-church-rec-ground",
  "grangewood-park",
  "lloyd-park-croydon",
] as const;

export type ClubSparkCourtId = typeof CLUBSPARK_COURT_IDS[number];

// ---------------------------------------------------------------------------
// Combined Court IDs
// ---------------------------------------------------------------------------

/**
 * All valid court IDs across all providers.
 */
export const ALL_COURT_IDS = [
  ...BETTER_COURT_IDS,
  ...CLUBSPARK_COURT_IDS,
] as const;

export type CourtId = typeof ALL_COURT_IDS[number];

// ---------------------------------------------------------------------------
// Type Guards
// ---------------------------------------------------------------------------

/**
 * Type guard to check if a string is a valid Better court ID.
 */
export function isBetterCourtId(id: string): id is BetterCourtId {
  return (BETTER_COURT_IDS as readonly string[]).includes(id);
}

/**
 * Type guard to check if a string is a valid ClubSpark court ID.
 */
export function isClubSparkCourtId(id: string): id is ClubSparkCourtId {
  return (CLUBSPARK_COURT_IDS as readonly string[]).includes(id);
}

/**
 * Type guard to check if a string is a valid court ID.
 */
export function isValidCourtId(id: string): id is CourtId {
  return (ALL_COURT_IDS as readonly string[]).includes(id);
}

/**
 * Validates an array of court IDs, returning only valid ones.
 * Logs warnings for any invalid IDs found.
 */
export function validateCourtIds(ids: string[]): CourtId[] {
  const valid: CourtId[] = [];
  const invalid: string[] = [];

  for (const id of ids) {
    if (isValidCourtId(id)) {
      valid.push(id);
    } else {
      invalid.push(id);
    }
  }

  if (invalid.length > 0) {
    console.warn(
      `Found ${invalid.length} invalid court ID(s): ${invalid.join(", ")}`
    );
    console.warn(`Valid court IDs are: ${ALL_COURT_IDS.join(", ")}`);
  }

  return valid;
}
