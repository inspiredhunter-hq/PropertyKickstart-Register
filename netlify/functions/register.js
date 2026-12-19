// netlify/functions/register.js
//
// Handles registration form submission:
//   1. Looks up the property (if a code was provided) to confirm it and get
//      its live URL + Notion page id for the relation.
//   2. Creates/updates a Brevo contact (upsert by email) with attribution.
//   3. Finds-or-creates the investor in Notion's Investors DB (CRM) — updates
//      an existing investor record by email rather than duplicating.
//   4. Returns a redirect target (live Property URL) or a flag to show the
//      generic "you're registered" confirmation.
//
// Never fetches, references, or returns any PDF or PDF-derived field.
//
// Uses raw fetch against Notion's REST API (not the @notionhq/client SDK)
// with API version 2025-09-03. The Property Deals Pipeline database has
// multiple data sources, which the older SDK's databases.query() cannot
// handle (fails with validation_error: "Databases with multiple data
// sources are not supported in this API version"). The data-source-specific
// query/create/update endpoints work correctly regardless of whether the
// parent database is single- or multi-source.
//
// Property Code is the canonical text identifier. Legacy Property ID is a
// separate numeric field queried only for explicit PKD-XX compatibility.
//
// Required environment variables (set in Netlify site settings):
//   NOTION_TOKEN            - Notion internal integration secret
//   PK_Register_Brevo_Key   - Brevo API v3 key

const NOTION_API_VERSION = "2025-09-03";
const NOTION_API_BASE = "https://api.notion.com/v1";

// Property Deals Pipeline's main data source.
const PIPELINE_DATA_SOURCE_ID = "fefec549-07c4-46a6-b932-cd05a38e0e92";
// Investors DB is the CRM destination for all registrations (not a separate
// log) — see ACT-572 for the decision to fold registrations into the
// existing Investors DB rather than a standalone Property Registrations DB.
const INVESTORS_DATA_SOURCE_ID = "0c8ed56c-8c78-40ba-9f44-b8e8c97d0aec";
const BREVO_LIST_ID = 8; // "Registrations - Website"
const PROPERTY_CODE_PATTERN = /^[A-Z]{2,3}-[A-Z]{2}-[A-Z0-9]{5}$/;
const LEGACY_PROPERTY_CODE_PATTERN = /^PKD-(\d+)$/;

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeMobile(value) {
  let mobile = String(value || "").trim().replace(/[\s().-]/g, "");
  if (mobile.startsWith("00")) mobile = "+" + mobile.slice(2);
  // Convert a UK mobile in national format to E.164 for storage and sync.
  if (/^07\d{9}$/.test(mobile)) mobile = "+44" + mobile.slice(1);
  return /^\+[1-9]\d{6,14}$/.test(mobile) ? mobile : null;
}

async function notionRequest(path, token, options = {}) {
  const res = await fetch(`${NOTION_API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": NOTION_API_VERSION,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.message || `Notion API error (${res.status})`);
    err.status = res.status;
    err.code = body.code;
    err.body = body;
    throw err;
  }
  return body;
}

function getText(prop) {
  if (!prop) return null;
  if (prop.type === "title") return (prop.title || []).map((t) => t.plain_text).join("");
  if (prop.type === "rich_text") return (prop.rich_text || []).map((t) => t.plain_text).join("");
  if (prop.type === "select") return prop.select ? prop.select.name : null;
  if (prop.type === "url") return prop.url;
  if (prop.type === "number") return prop.number;
  if (prop.type === "unique_id") {
    if (!prop.unique_id) return null;
    const { prefix, number } = prop.unique_id;
    return prefix ? `${prefix}-${number}` : String(number);
  }
  return null;
}

function getLegacyPropertyIdNumber(prop) {
  if (!prop) return null;
  if (prop.type === "unique_id") {
    const value = prop.unique_id || {};
    const number = Number(value.number);
    return String(value.prefix || "").toUpperCase() === "PKD" && Number.isSafeInteger(number)
      ? number
      : null;
  }
  // Retain compatibility with installations where the field is a plain number.
  if (prop.type === "number" && Number.isSafeInteger(prop.number)) return prop.number;
  return null;
}

function parsePropertyIdentifier(value) {
  const code = String(value || "").trim().toUpperCase();
  if (PROPERTY_CODE_PATTERN.test(code)) return { type: "current", code };
  const legacyMatch = code.match(LEGACY_PROPERTY_CODE_PATTERN);
  if (legacyMatch) return { type: "legacy", code, number: Number(legacyMatch[1]) };
  return null;
}

function isSafePropertyUrl(value) {
  if (!value || typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const allowedHosts = new Set(["www.propertykickstart.co.uk", "propertykickstart.co.uk"]);
    if (url.protocol !== "https:" || !allowedHosts.has(url.hostname) || !/^\/listing\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return null;
    if (url.username || url.password || url.port) return null;
    return `${url.origin}${url.pathname}`;
  } catch (_) {
    return null;
  }
}

async function findPipelinePage(token, identifier) {
  const filter = identifier.type === "current"
    ? { property: "Property Code", rich_text: { equals: identifier.code } }
    : { property: "Legacy Property ID", unique_id: { equals: identifier.number } };
  const response = await notionRequest(
    `/data_sources/${PIPELINE_DATA_SOURCE_ID}/query`,
    token,
    {
      method: "POST",
      body: JSON.stringify({ filter, page_size: 1 }),
    }
  );
  const page = (response.results || [])[0];
  if (!page) return null;

  const props = page.properties || {};
  if (identifier.type === "current") {
    const matchedCode = getText(props["Property Code"]);
    if (String(matchedCode || "").trim().toUpperCase() !== identifier.code) return null;
  } else {
    if (getLegacyPropertyIdNumber(props["Legacy Property ID"]) !== identifier.number) return null;
  }
  return page;
}

async function findInvestorByEmail(token, email) {
  const response = await notionRequest(
    `/data_sources/${INVESTORS_DATA_SOURCE_ID}/query`,
    token,
    {
      method: "POST",
      body: JSON.stringify({
        filter: { property: "Email", email: { equals: email } },
        page_size: 1,
      }),
    }
  );
  if (!response.results || response.results.length === 0) return null;
  return response.results[0];
}

async function upsertBrevoContact(apiKey, payload) {
  const res = await fetch("https://api.brevo.com/v3/contacts", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  // Brevo returns 400 duplicate_parameter if contact exists; treat as success
  // and fall through to an update call.
  if (res.status === 201) return { created: true };
  if (res.status === 204) return { created: false };

  const body = await res.json().catch(() => ({}));
  if (res.status === 400 && body.code === "duplicate_parameter") {
    const updateRes = await fetch(
      `https://api.brevo.com/v3/contacts/${encodeURIComponent(payload.email)}`,
      {
        method: "PUT",
        headers: {
          "api-key": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          attributes: payload.attributes,
          listIds: payload.listIds,
        }),
      }
    );
    if (updateRes.ok) return { created: false, updated: true };
    throw new Error(`Brevo update failed: ${updateRes.status}`);
  }
  throw new Error(`Brevo create failed: ${res.status} ${JSON.stringify(body)}`);
}

exports.handler = async (event) => {
  const headers = { "Content-Type": "application/json" };

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  }

  let data;
  try {
    data = JSON.parse(event.body || "{}");
  } catch (e) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  const listings = data?.requirements !== undefined;
  let note;
  const preferences = {};
  if (listings) {
    const choices = [["East Midlands","East of England","London","North East","North West","Scotland","South East","South West","Wales","West Midlands","Yorkshire and the Humber"],["Buy to Let","Development Opportunity","HMO","Housing Association","Portfolio","Serviced Accommodation","Supported Living"],["Apartment","Apartment Block","Bungalow","Detached House","Mixed Commercial and Residential","Portfolio","Semi-Commercial","Semi-Detached House","Terraced House"],["Up to £125,000","£125,000 to £250,000","£250,000 to £500,000","£500,000 to £1,000,000","£1,000,000 to £5,000,000","£5,000,000+"]];
    const values = data.requirements;
    if (!Array.isArray(values) || values.length !== 4 || values.some((v,i) =>
      !Array.isArray(v) || v.length > (i===3 ? 1 : choices[i].length) ||
      v.some(x=>!choices[i].includes(x)))) {
      return {statusCode:400,headers,body:JSON.stringify({error:"Please review your preferences."})};
    }
    const [regions, strategies, types, prices] = values;
    const codes = ["EM","EE","London","NE","NW","Scotland","SE","SW","Wales","WM","YH"];
    const bands = ["Up to £125000","£125000 - £250000","£250000 - £500000","£500000 - £1000000","£1000000 - £5000000","£5000000+"];
    const multi = (field, items) => {
      preferences[field] = {multi_select:[...new Set(items)].map(name=>({name}))};
    };
    multi("Preferred Region", regions.map(x=>codes[choices[0].indexOf(x)]));
    multi("Preferred Strategy", strategies);
    multi("Preferred Property Type",types.map(x=>x==="Semi-Commercial"?"Semi Commercial":x==="Mixed Commercial and Residential"?"Mixed commercial and residential":x));
    const band = bands[choices[3].indexOf(prices[0])];
    preferences["Preferred Price Range"]={select:band?{name:band}:null};
    data.source = data.utmSource = "listings.propertykickstart.co.uk";
    data.propertyCode = "";
    note = {object:"block",type:"paragraph",paragraph:{rich_text:[{type:"text",text:{content:
      data.source+" · "+new Date().toISOString()+"\n"+
      ["Region","Strategy","Property type","Purchase price"].map((k,i)=>k+": "+(values[i].join(", ")||"Any")).join("\n")
    }}]}};
  }
  const firstName = String(data.firstName || "").trim();
  const lastName = String(data.lastName || "").trim();
  const email = String(data.email || "").trim().toLowerCase();
  const mobileInput = String(data.mobile || "").trim();
  const mobile = normalizeMobile(mobileInput);
  const marketingConsent = data.marketingConsent === true;
  const propertyCodeRaw = String(data.propertyCode || "").trim();
  const submittedPropertyCode = propertyCodeRaw ? propertyCodeRaw.toUpperCase() : "";
  const source = String(data.source || "").trim();
  const campaign = String(data.campaign || "").trim();
  const utmSource = String(data.utmSource || "").trim();
  const utmMedium = String(data.utmMedium || "").trim();
  const utmCampaign = String(data.utmCampaign || "").trim();
  const landingPageUrl = String(data.landingPageUrl || "").trim();

  if(listings && (email.length>254 || mobileInput.length>32 || firstName.length+lastName.length>119 || data.companyWebsite)){
    return {statusCode:400,headers,body:JSON.stringify({error:'Please check your contact details.'})};
  }
  if (!firstName || !lastName || !email || !mobileInput) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: "Please enter your name, email and mobile number to continue." }),
    };
  }
  if (!isValidEmail(email)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Please enter a valid email address." }) };
  }
  if (!mobile) {
    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: "Please enter a valid mobile number, including your country code if outside the UK." }),
    };
  }
  const propertyIdentifier = submittedPropertyCode ? parsePropertyIdentifier(submittedPropertyCode) : null;
  if (submittedPropertyCode && !propertyIdentifier) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Enter a valid property code." }) };
  }
  if (landingPageUrl) {
    try {
      const landingUrl = new URL(landingPageUrl);
      if (landingUrl.searchParams.has("property")) {
        const landingCode = String(landingUrl.searchParams.get("property") || "").trim().toUpperCase();
        const landingIdentifier = parsePropertyIdentifier(landingCode);
        if (!propertyIdentifier || !landingIdentifier || landingIdentifier.code !== propertyIdentifier.code) {
          return {
            statusCode: 400,
            headers,
            body: JSON.stringify({ error: "This property link is incomplete or no longer valid." }),
          };
        }
      }
    } catch (_) {
      // The landing-page URL is attribution data only; it is never a redirect target.
    }
  }
  if(listings && !event.listingsRoute)return {statusCode:400,headers,body:JSON.stringify({error:'Please reload the listings form.'})};
  if (listings && (event.live !== true || process.env.LISTINGS_ENABLED !== "true")) {
    return {statusCode:200,headers,body:JSON.stringify({preview:true})};
  }
  if (!process.env.NOTION_TOKEN) {
    console.error("Missing required NOTION_TOKEN env var");
    return { statusCode: 500, headers, body: JSON.stringify({ error: "Server misconfigured" }) };
  }

  let verified;
  if(listings){
    try {
      verified=await require('./lib/listings').verifyUpdate(event.store,email,
        [data.requirements,marketingConsent,firstName,lastName,mobile],String(data.verificationCode||'').trim());
    } catch {
      return {statusCode:503,headers,body:JSON.stringify({error:'Verification is temporarily unavailable. Please try again.'})};
    }
    if(verified.deliveryFailed)return {statusCode:502,headers,body:JSON.stringify({error:'We couldn’t send your code. Please request another one.'})};
    if(verified.verificationRequired)return {statusCode:200,headers,body:JSON.stringify(verified)};
  }
  const notionToken = process.env.NOTION_TOKEN;

  // Step 1: resolve property if a code was given
  let pipelinePage = null;
  let propertyUrl = null;
  let isLive = false;
  let registrationType = "General Alert Only";
  let issue = null;
  let propertyCode = "";

  if (propertyIdentifier) {
    try {
      pipelinePage = await findPipelinePage(notionToken, propertyIdentifier);
    } catch (err) {
      console.error("Pipeline lookup failed during registration:", err.status, err.message);
      return {
        statusCode: 503,
        headers,
        body: JSON.stringify({ error: "We couldn't verify this property code. Please try again shortly." }),
      };
    }
    if (!pipelinePage) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: "We couldn't find this property code. Please check the link and try again." }),
      };
    }

    const pipelineProperties = pipelinePage.properties || {};
    const canonicalCode = String(getText(pipelineProperties["Property Code"]) || "").trim().toUpperCase();
    if (!PROPERTY_CODE_PATTERN.test(canonicalCode)) {
      console.error("Matched property has no valid canonical Property Code:", pipelinePage.id);
      return {
        statusCode: 409,
        headers,
        body: JSON.stringify({ error: "This property link needs attention. Please try again later." }),
      };
    }
    propertyCode = canonicalCode;
    const availability = getText(pipelineProperties["Availability"]);
    propertyUrl = isSafePropertyUrl(getText(pipelineProperties["Property URL"]));
    isLive = availability === "Available";
    registrationType = "Property-Specific";
    if (!propertyUrl) {
      issue = "property_url_unavailable";
      console.error("Matched property is missing a safe listing URL:", { propertyCode, pageId: pipelinePage.id });
    }
  }

  // Step 2: upsert Brevo contact
  let brevoSynced = false;
  let brevoError = null;
  if (!listings && marketingConsent && process.env.PK_Register_Brevo_Key) {
    try {
      await upsertBrevoContact(process.env.PK_Register_Brevo_Key, {
        email,
        attributes: {
          FIRSTNAME: firstName,
          LASTNAME: lastName,
          ...(listings ? {} : { SMS: mobile }),
          EMAIL_CONSENT: true,
          OPT_IN: true,
          ...(listings ? {} : {PROPERTY_CODE: propertyCode, PROPERTY_URL: propertyUrl || ""}),
          SOURCE_PLATFORM: source || "",
          CAMPAIGN_ID: campaign || "",
        },
        listIds: [BREVO_LIST_ID],
        updateEnabled: true,
      });
      brevoSynced = true;
    } catch (err) {
      console.error("Brevo sync failed");
      brevoError = err.message;
    }
  } else if (!listings && marketingConsent) {
    // A marketing integration issue must never block the requested property
    // redirect or general registration. The consent choice is still recorded.
    console.error("Brevo opt-in sync skipped because PK_Register_Brevo_Key is missing");
    brevoError = "missing_brevo_key";
  }

  // Step 3: find-or-create the investor record in Investors DB
  const redirectTo = isLive && propertyUrl ? propertyUrl : null;
  let notionError = null;
  try {
    // Find-or-update by email rather than always creating a new investor row.
    const existing = await findInvestorByEmail(notionToken, email);
    if(listings){
      note.paragraph.rich_text[0].text.content+='\nSaturday Supplement: '+(marketingConsent?'double opt-in requested (not proof of subscription)':'not requested');
    }
    const properties = {
      "Full Name": { title: [{ text: { content: [firstName, lastName].join(" ") } }] },
      "First Name": { rich_text: [{ text: { content: firstName } }] },
      "Last Name": { rich_text: [{ text: { content: lastName } }] },
      Email: { email },
      Phone: { phone_number: mobile },
      "Property Code Entered": { rich_text: [{ text: { content: propertyCode } }] },
      Source: { select: { name: "Website" } },
      "Campaign ID": { rich_text: [{ text: { content: campaign } }] },
      "UTM Source": { rich_text: [{ text: { content: utmSource } }] },
      "UTM Medium": { rich_text: [{ text: { content: utmMedium } }] },
      "UTM Campaign": { rich_text: [{ text: { content: utmCampaign } }] },
      "Landing Page URL": landingPageUrl ? { url: landingPageUrl } : undefined,
      "Property URL at Submission": propertyUrl ? { url: propertyUrl } : undefined,
      "Redirected To": redirectTo ? { url: redirectTo } : undefined,
      "Registration Type": { select: { name: registrationType } },
      "Consent Given": { checkbox: !listings && marketingConsent },
      "Submitted At": { date: { start: new Date().toISOString() } },
      "Brevo Contact Synced": { checkbox: brevoSynced },
    };
    if (pipelinePage) {
      const existingDealIds = (existing && existing.properties && existing.properties["Deals Shared"] && existing.properties["Deals Shared"].relation || [])
        .map((relation) => relation.id)
        .filter(Boolean);
      const dealIds = Array.from(new Set([...existingDealIds, pipelinePage.id]));
      properties["Deals Shared"] = { relation: dealIds.map((id) => ({ id })) };
    }
    // Strip undefined keys (Notion API rejects undefined values)
    Object.keys(properties).forEach((k) => properties[k] === undefined && delete properties[k]);

    if (existing && listings) {
      const prior = ["Preferred Region","Preferred Strategy","Preferred Property Type","Preferred Price Range"].map(key=>{
        const field = existing.properties?.[key];
        return key+": "+(field?.multi_select?.map(o=>o.name).join(", ") || field?.select?.name || "Any");
      });
      prior.unshift("Full Name: "+(getText(existing.properties?.["Full Name"])||"Not recorded"),
        "Phone: "+(existing.properties?.Phone?.phone_number||"Not recorded"));
      const previous = {object:"block",type:"paragraph",paragraph:{rich_text:[{type:"text",text:{
        content:"Previous preferences before submission · "+new Date().toISOString()+"\n"+prior.join("\n")
      }}]}};
      if (verified.historyFor!==existing.id) {
        await notionRequest(`/blocks/${existing.id}/children`, notionToken, {
        method:"PATCH", body:JSON.stringify({children:[previous,note]})
      });
        verified.historySaved(existing.id);
      }
      const refresh=["Full Name","First Name","Last Name","Phone","Submitted At"];
      for (const key of Object.keys(properties)) {
        if(!refresh.includes(key))delete properties[key];
      }
    }
    // All and Any explicitly remove earlier constraints.
    Object.assign(properties, preferences);
    if (existing && Object.keys(properties).length) {
      await notionRequest(`/pages/${existing.id}`, notionToken, {
        method: "PATCH",
        body: JSON.stringify({ properties }),
      });
    } else if (!existing) {
      properties["Status"] = { select: { name: "Warm Lead" } };
      await notionRequest(`/pages`, notionToken, {
        method: "POST",
        body: JSON.stringify({
          parent: { data_source_id: INVESTORS_DATA_SOURCE_ID },
          ...(listings ? {children:[note]} : {}),
          properties,
        }),
      });
    }
  } catch (err) {
    console.error("Notion investor record failed:", err.status);
    notionError = err.message || "Save failed";
  }

  if(verified){
    try { await verified.finish(!notionError); }
    catch { console.error("Verification state could not be finalised"); }
  }
  // A Listings submission requires a successful CRM save.
  if ((listings || !brevoSynced) && notionError) {
    return {
      statusCode: 502,
      headers,
      body: JSON.stringify({
        error: "We couldn't complete your registration right now. Please try again shortly.",
      }),
    };
  }

  let newsletter;
  if(listings && marketingConsent){
    try{
      await require('./lib/listings').startSubscription(email);
      newsletter='requested';
    }catch{newsletter='unavailable';}
  }
  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      success: true, newsletter,
      redirectTo, // null if no live property resolved
      isLive,
      registrationType,
      issue,
    }),
  };
};



