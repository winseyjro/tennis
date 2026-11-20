#!/usr/bin/env ts-node
/**
 * ClubSpark API Investigation Script
 * 
 * This script attempts to reverse-engineer the ClubSpark booking API
 * by making requests similar to what their booking page would make.
 * 
 * Run: npx ts-node scripts/investigate-clubspark.ts
 */

import https from 'https';
import http from 'http';

interface ApiEndpoint {
  url: string;
  method: string;
  headers?: Record<string, string>;
  description: string;
}

const CLUBSPARK_VENUES = [
  'BatterseaParkTennisCourts',
  'QueensParkTennisCourts',
  'WimbledonPark',
  'hollandpark2',
  'BruceCastlePark',
];

const BASE_URL = 'clubspark.lta.org.uk';

// Common endpoints to try based on typical booking systems
const ENDPOINTS_TO_TEST: ApiEndpoint[] = [
  // OpenActive API (if they implement it)
  {
    url: '/api/openactive/facility-uses',
    method: 'GET',
    description: 'OpenActive facility uses endpoint',
  },
  {
    url: '/api/openactive/scheduled-sessions',
    method: 'GET',
    description: 'OpenActive scheduled sessions',
  },
  
  // Typical REST API patterns
  {
    url: '/api/booking/availability',
    method: 'GET',
    description: 'Generic availability endpoint',
  },
  {
    url: '/api/courts/availability',
    method: 'GET',
    description: 'Courts availability endpoint',
  },
  {
    url: '/api/v1/availability',
    method: 'GET',
    description: 'Versioned API availability',
  },
  
  // AJAX patterns (like Better.org.uk)
  {
    url: '/Booking/GetAvailability',
    method: 'GET',
    description: 'ASP.NET MVC-style availability',
  },
  {
    url: '/booking/slots',
    method: 'GET',
    description: 'Booking slots endpoint',
  },
  {
    url: '/api/slots',
    method: 'GET',
    description: 'API slots endpoint',
  },
];

function makeRequest(venue: string, endpoint: ApiEndpoint): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const path = `/${venue}${endpoint.url}`;
    
    const options: https.RequestOptions = {
      hostname: BASE_URL,
      path: path,
      method: endpoint.method,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'Accept': 'application/json, text/javascript, */*',
        'Accept-Language': 'en-GB,en;q=0.9',
        'Referer': `https://${BASE_URL}/${venue}/Booking/BookByDate`,
        ...endpoint.headers,
      },
    };

    const req = https.request(options, (res) => {
      let body = '';
      
      res.on('data', (chunk) => {
        body += chunk;
      });
      
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          body,
          headers: res.headers,
        });
      });
    });

    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error('Request timeout'));
    });

    req.end();
  });
}

async function testEndpoint(venue: string, endpoint: ApiEndpoint): Promise<void> {
  try {
    const result = await makeRequest(venue, endpoint);
    
    if (result.status === 200) {
      console.log(`✅ FOUND: ${endpoint.url}`);
      console.log(`   Status: ${result.status}`);
      console.log(`   Content-Type: ${result.headers['content-type']}`);
      
      // Try to parse as JSON
      try {
        const json = JSON.parse(result.body);
        console.log(`   Response (JSON):`);
        console.log(JSON.stringify(json, null, 2).slice(0, 500));
      } catch {
        console.log(`   Response (${result.body.length} chars):`);
        console.log(result.body.slice(0, 300));
      }
      console.log('');
    } else if (result.status === 404) {
      // Expected for most - don't log
    } else if (result.status === 302 || result.status === 301) {
      console.log(`🔀 REDIRECT: ${endpoint.url} -> ${result.headers.location}`);
    } else {
      console.log(`⚠️  ${result.status}: ${endpoint.url}`);
    }
  } catch (err: any) {
    if (err.message !== 'Request timeout') {
      console.log(`❌ ERROR: ${endpoint.url} - ${err.message}`);
    }
  }
}

async function investigateVenue(venue: string): Promise<void> {
  console.log(`\n${'='.repeat(70)}`);
  console.log(`🎾 Investigating: ${venue}`);
  console.log(`   URL: https://${BASE_URL}/${venue}`);
  console.log(`${'='.repeat(70)}\n`);

  // Test the main booking page first to ensure venue exists
  try {
    const mainPage = await makeRequest(venue, {
      url: '/Booking/BookByDate',
      method: 'GET',
      description: 'Main booking page',
    });
    
    if (mainPage.status === 404) {
      console.log(`❌ Venue not found - skipping\n`);
      return;
    }
    
    console.log(`✅ Venue exists (status ${mainPage.status})`);
    console.log(`   Page size: ${mainPage.body.length} bytes\n`);
    
    // Look for API hints in the HTML
    const apiHints = [
      /\/api\/[^\s"']+/gi,
      /data-endpoint="([^"]+)"/gi,
      /fetch\(['"]([^'"]+)['"]/gi,
      /axios\.(get|post)\(['"]([^'"]+)['"]/gi,
    ];
    
    const foundUrls = new Set<string>();
    apiHints.forEach(regex => {
      const matches = mainPage.body.matchAll(regex);
      for (const match of matches) {
        const url = match[1] || match[0];
        if (url.includes('api') || url.includes('booking') || url.includes('slot')) {
          foundUrls.add(url);
        }
      }
    });
    
    if (foundUrls.size > 0) {
      console.log(`🔍 Found potential API URLs in HTML:`);
      foundUrls.forEach(url => console.log(`   - ${url}`));
      console.log('');
    }
    
  } catch (err: any) {
    console.log(`❌ Could not load venue page: ${err.message}\n`);
    return;
  }

  // Test all known endpoints
  console.log(`Testing ${ENDPOINTS_TO_TEST.length} potential endpoints...\n`);
  
  for (const endpoint of ENDPOINTS_TO_TEST) {
    await testEndpoint(venue, endpoint);
    // Small delay to avoid hammering the server
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function main() {
  console.log('🔬 ClubSpark API Investigation Tool');
  console.log('=====================================\n');
  console.log(`Testing ${CLUBSPARK_VENUES.length} venues with ${ENDPOINTS_TO_TEST.length} endpoint patterns each\n`);

  // Test just the first venue in detail for now
  await investigateVenue(CLUBSPARK_VENUES[0]);
  
  console.log('\n\n📋 Summary');
  console.log('==========');
  console.log('If no endpoints were found, the next step is to:');
  console.log('1. Manually visit https://clubspark.lta.org.uk/BatterseaParkTennisCourts/Booking/BookByDate');
  console.log('2. Open Chrome DevTools (F12) -> Network tab');
  console.log('3. Click through dates and courts');
  console.log('4. Look for XHR/Fetch requests that return availability data');
  console.log('5. Document the actual endpoint URLs and request/response format\n');
}

main().catch(console.error);
