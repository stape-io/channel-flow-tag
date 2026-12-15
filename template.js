const computeEffectiveTldPlusOne = require('computeEffectiveTldPlusOne');
const decodeUriComponent = require('decodeUriComponent');
const encodeUriComponent = require('encodeUriComponent');
const getAllEventData = require('getAllEventData');
const getCookieValues = require('getCookieValues');
const getEventData = require('getEventData');
const getRequestHeader = require('getRequestHeader');
const getTimestampMillis = require('getTimestampMillis');
const getType = require('getType');
const makeInteger = require('makeInteger');
const makeString = require('makeString');
const Object = require('Object');
const parseUrl = require('parseUrl');
const setCookie = require('setCookie');

/*==============================================================================
==============================================================================*/

const BROWSER_COOKIE_SIZE_LIMIT = 4096;
const DEFAULT_CLICK_ID_LIFETIME_DAYS = 90;
const DEFAULT_CLICK_IDS = [
  { param: 'gclid', lifetimeDays: 90 },
  { param: 'gbraid', lifetimeDays: 90 },
  { param: 'wbraid', lifetimeDays: 90 },
  { param: 'dclid', lifetimeDays: 90 },
  { param: 'fbclid', lifetimeDays: 90 },
  { param: 'ttclid', lifetimeDays: 28 },
  { param: 'msclkid', lifetimeDays: 90 },
  { param: 'li_fat_id', lifetimeDays: 365 },
  { param: 'twclid', lifetimeDays: 395 },
  { param: 'ScCid', lifetimeDays: 28 },
  { param: 'epik', lifetimeDays: 60 },
  { param: 'rdt_cid', lifetimeDays: 395 }
];
// Only click IDs that platforms add to paid ad clicks alone (checked 2026-12-14). fbclid is
// also added to organic Facebook links and epik has been reported on organic Pinterest pins,
// so neither sets a source and medium.
const CLICK_ID_INFERENCE = {
  gclid: { source: 'google', medium: 'cpc' },
  gbraid: { source: 'google', medium: 'cpc' },
  wbraid: { source: 'google', medium: 'cpc' },
  dclid: { source: 'google', medium: 'display' },
  msclkid: { source: 'bing', medium: 'cpc' },
  ttclid: { source: 'tiktok', medium: 'cpc' },
  li_fat_id: { source: 'linkedin', medium: 'cpc' },
  twclid: { source: 'twitter', medium: 'cpc' },
  ScCid: { source: 'snapchat', medium: 'cpc' },
  rdt_cid: { source: 'reddit', medium: 'cpc' }
};
const TOUCH_FIELDS = ['source', 'medium', 'campaign', 'term', 'content', 'id', 'landing_page', 'referrer'];
const UTM_TOUCH_FIELDS = ['source', 'medium', 'campaign', 'term', 'content', 'id'];

const eventData = getAllEventData();

if (!isConsentGivenOrNotRequired(data, eventData)) {
  return data.gtmOnSuccess();
}

const parsedUrl = parseUrl(
  data.urlSource === 'page_location_default' ? getEventData('page_location') : data.urlSource
);

if (!parsedUrl) {
  return data.gtmOnFailure();
}

const noEncodeCookie = !!data.noEncodeCookie;
const maxCookieSize = getMaxCookieSize();

// A visitor without a journey cookie is on their very first tracked hit.
const isFirstVisit = !getCookieValue('channel_flow');
const channelFlow = trimChannelFlow(getChannelFlow());

if (!channelFlow) {
  return data.gtmOnFailure();
}

const cookieOptions = {
  domain: getCookieDomain(),
  path: '/',
  samesite: data.cookieSameSite || 'Lax',
  secure: true,
  httpOnly: isUIFieldTrue(data.cookieHttpOnly)
};
if (data.cookieTime > 0) cookieOptions['max-age'] = data.cookieTime;

writeCookie('channel_flow', channelFlow);
writeCookie('channel_flow_first', getFirstChannelFromChannelFlow(channelFlow));
writeCookie('channel_flow_last', getLastChannelFromChannelFlow(channelFlow));

if (data.storeFirstUTM) storeFirstUTM();
if (data.storeLastUTM) storeLastUTM();
if (data.storeTouchDetails) storeTouchDetails();

return data.gtmOnSuccess();

/*==============================================================================
Helpers
==============================================================================*/

function getChannelFlow() {
  const channelFlowCookie = getCookieValue('channel_flow');
  const currentChannel = getCurrentChannel();

  if (!channelFlowCookie) {
    return currentChannel;
  }

  if (currentChannel === 'direct/none' || currentChannel === '') {
    return channelFlowCookie;
  }

  const channelFlowLastCookie = getCookieValue('channel_flow_last');

  if (currentChannel === channelFlowLastCookie) {
    return channelFlowCookie;
  }

  return channelFlowCookie + ',' + currentChannel;
}

function getCookieValue(name) {
  const value = getCookieValues(name, true)[0];
  if (!value) return value;
  // Cookies stored unencoded by older versions may contain a literal '%' that can't be decoded.
  return decodeUriComponent(value) || value;
}

function getCurrentChannel() {
  const utmSource = parsedUrl.searchParams.utm_source;
  const utmMedium = parsedUrl.searchParams.utm_medium;

  if (utmSource || utmMedium) {
    return (utmSource ? utmSource : 'direct') + '/' + (utmMedium ? utmMedium : 'none');
  }

  // Unset (tags saved before this option existed) means off, so their journey doesn't change.
  if (data.detectPaidClickIds === true) {
    // Built-in list: the Click IDs table only decides what is stored, not what counts as paid.
    const paid = getPaidClickIdChannel(parsedUrl, DEFAULT_CLICK_IDS);
    if (paid) return paid.source + '/' + paid.medium;
  }

  const parsedReferrer = parseUrl(getPageReferrer());

  if (!parsedReferrer) {
    return 'direct/none';
  }

  const referrerHostname = parsedReferrer.hostname;

  if (
    referrerHostname &&
    data.ignoreReferrerExpression &&
    referrerHostname.match(data.ignoreReferrerExpression)
  ) {
    return '';
  }

  if (isOwnHostname(referrerHostname, parsedUrl.hostname)) {
    return 'direct/none';
  }

  if (
    referrerHostname &&
    data.searchEngineExpression &&
    referrerHostname.match(data.searchEngineExpression)
  ) {
    const referrerHostnameParts = referrerHostname.replace('www.', '').split('.');
    return referrerHostnameParts[0] + '/organic';
  }

  if (
    referrerHostname &&
    data.excludeReferrerExpression &&
    referrerHostname.match(data.excludeReferrerExpression)
  ) {
    return 'direct/none';
  }

  return referrerHostname + '/referral';
}

function getLastChannelFromChannelFlow(channelFlow) {
  const channels = channelFlow.split(',');

  return channels[channels.length - 1];
}

function getFirstChannelFromChannelFlow(channelFlow) {
  const channels = channelFlow.split(',');

  return channels[0];
}

function getMaxCookieSize() {
  if (!data.limitCookieSize) return 0;

  const size = makeInteger(data.maxCookieSize);
  return size > 0 && size < BROWSER_COOKIE_SIZE_LIMIT ? size : BROWSER_COOKIE_SIZE_LIMIT;
}

function getCookieValueSize(value) {
  const encodedValue = encodeUriComponent(value) || value;
  if (!noEncodeCookie) return encodedValue.length;
  // Each %XX escape stands for one byte of the raw UTF-8 value.
  return encodedValue.length - 2 * (encodedValue.split('%').length - 1);
}

function getCookieSize(name, value) {
  return name.length + 1 + getCookieValueSize(value);
}

function trimChannelFlow(channelFlow) {
  if (!maxCookieSize || !channelFlow) return channelFlow;

  const channels = channelFlow.split(',');
  const separatorSize = getCookieValueSize(',');
  let cookieSize = getCookieSize('channel_flow', channelFlow);

  // The first channel is kept because channel_flow_first is derived from it.
  while (cookieSize > maxCookieSize && channels.length > 2) {
    cookieSize = cookieSize - getCookieValueSize(channels.splice(1, 1)[0]) - separatorSize;
  }

  return channels.join(',');
}

function writeCookie(name, value, options) {
  if (maxCookieSize && getCookieSize(name, value) > maxCookieSize) return;
  setCookie(name, value, options || cookieOptions, noEncodeCookie);
}

function storeFirstUTM() {
  if (
    !getCookieValue('utm_source_first') &&
    !getCookieValue('utm_medium_first') &&
    !getCookieValue('utm_campaign_first') &&
    !getCookieValue('utm_content_first') &&
    !getCookieValue('utm_term_first') &&
    (parsedUrl.searchParams.utm_source ||
      parsedUrl.searchParams.utm_medium ||
      parsedUrl.searchParams.utm_campaign ||
      parsedUrl.searchParams.utm_content ||
      parsedUrl.searchParams.utm_term)
  ) {
    writeCookie(
      'utm_source_first',
      parsedUrl.searchParams.utm_source ? makeString(parsedUrl.searchParams.utm_source) : ''
    );
    writeCookie(
      'utm_medium_first',
      parsedUrl.searchParams.utm_medium ? makeString(parsedUrl.searchParams.utm_medium) : ''
    );
    writeCookie(
      'utm_campaign_first',
      parsedUrl.searchParams.utm_campaign ? makeString(parsedUrl.searchParams.utm_campaign) : ''
    );
    writeCookie(
      'utm_content_first',
      parsedUrl.searchParams.utm_content ? makeString(parsedUrl.searchParams.utm_content) : ''
    );
    writeCookie(
      'utm_term_first',
      parsedUrl.searchParams.utm_term ? makeString(parsedUrl.searchParams.utm_term) : ''
    );
  }
}

function storeLastUTM() {
  if (
    parsedUrl.searchParams.utm_source ||
    parsedUrl.searchParams.utm_medium ||
    parsedUrl.searchParams.utm_campaign ||
    parsedUrl.searchParams.utm_content ||
    parsedUrl.searchParams.utm_term
  ) {
    writeCookie(
      'utm_source',
      parsedUrl.searchParams.utm_source ? makeString(parsedUrl.searchParams.utm_source) : ''
    );
    writeCookie(
      'utm_medium',
      parsedUrl.searchParams.utm_medium ? makeString(parsedUrl.searchParams.utm_medium) : ''
    );
    writeCookie(
      'utm_campaign',
      parsedUrl.searchParams.utm_campaign ? makeString(parsedUrl.searchParams.utm_campaign) : ''
    );
    writeCookie(
      'utm_content',
      parsedUrl.searchParams.utm_content ? makeString(parsedUrl.searchParams.utm_content) : ''
    );
    writeCookie(
      'utm_term',
      parsedUrl.searchParams.utm_term ? makeString(parsedUrl.searchParams.utm_term) : ''
    );
  }
}

function getCookieDomain() {
  if (data.cookieDomain && data.cookieDomain !== 'auto') return data.cookieDomain;
  return (
    computeEffectiveTldPlusOne(getEventData('page_location') || getRequestHeader('referer')) ||
    'auto'
  );
}

function isOwnHostname(hostname, pageHostname) {
  if (!hostname) return false;
  if (hostname === pageHostname) return true;
  const host = hostname.toLowerCase();
  return (data.ownDomains || []).some((row) => {
    const domain = makeString(row.domain || '').trim().toLowerCase();
    if (!domain) return false;
    return host === domain || host.slice(-(domain.length + 1)) === '.' + domain;
  });
}

/*==============================================================================
Touch details
==============================================================================*/

function storeTouchDetails() {
  const clickIdConfig = getClickIdConfig();
  const fieldNames = getTouchFieldNames(clickIdConfig);
  const touch = getCurrentTouch(parsedUrl, parseUrl(getPageReferrer()), clickIdConfig);
  const now = getTimestampMillis();
  const storedFirst = readTouch('cf_first_', fieldNames);
  const storedLast = readTouch('cf_last_', fieldNames);

  // Fields that can't be stored are dropped first, so the fingerprint, the write and the
  // stale-field cleanup all see the same touch.
  const firstTouch = touch ? fitTouch('cf_first_', touch) : null;
  const lastTouch = touch ? fitTouch('cf_last_', touch) : null;

  if (!storedFirst.ts && firstTouch) writeTouch('cf_first_', firstTouch, now, clickIdConfig);
  else if (!storedFirst.ts && data.firstTouchIncludesDirect && isFirstVisit) {
    writeTouch('cf_first_', fitTouch('cf_first_', getDirectTouch(parsedUrl)), now, clickIdConfig);
  } else refreshTouch('cf_first_', storedFirst);

  if (lastTouch && isNewLastTouch(lastTouch, storedLast, now, clickIdConfig)) {
    writeTouch('cf_last_', lastTouch, now, clickIdConfig);
    deleteStaleFields('cf_last_', storedLast, lastTouch);
  } else {
    refreshTouch('cf_last_', storedLast);
  }

  if (touch) writeLatestClickIds(touch, clickIdConfig);
}

function writeLatestClickIds(touch, clickIdConfig) {
  clickIdConfig.forEach((clickId) => {
    const value = touch.clickIds[clickId.param];
    if (!value || value === getCookieValue('cf_' + clickId.param)) return;
    writeCookie('cf_' + clickId.param, value, getCookieOptionsWithMaxAge(clickId.lifetimeDays * 86400));
  });
}

function fitsCookie(name, value) {
  return !maxCookieSize || getCookieSize(name, value) <= maxCookieSize;
}

function fitTouch(prefix, touch) {
  const fitted = { clickIds: {} };
  TOUCH_FIELDS.forEach((field) => {
    fitted[field] = touch[field] && fitsCookie(prefix + field, touch[field]) ? touch[field] : '';
  });
  Object.keys(touch.clickIds).forEach((param) => {
    if (fitsCookie(prefix + param, touch.clickIds[param])) fitted.clickIds[param] = touch.clickIds[param];
  });
  return fitted;
}

function getRepeatTouchWindowMinutes() {
  const value = data.repeatTouchWindow;
  if (value === undefined || value === null || value === '') return 30;
  const minutes = makeInteger(value);
  return minutes >= 0 ? minutes : 30;
}

function getTouchFingerprint(touch, clickIdConfig) {
  const clickIds = touch.clickIds || {};
  return [touch.source || '', touch.medium || '', touch.campaign || '']
    .concat(clickIdConfig.map((clickId) => clickIds[clickId.param] || touch[clickId.param] || ''))
    .join('|');
}

function isNewLastTouch(touch, storedLast, now, clickIdConfig) {
  if (!storedLast.ts) return true;
  if (getTouchFingerprint(touch, clickIdConfig) !== getTouchFingerprint(storedLast, clickIdConfig)) {
    return true;
  }
  return now - makeInteger(storedLast.ts) > getRepeatTouchWindowMinutes() * 60000;
}

function getCookieOptionsWithMaxAge(maxAge) {
  const options = {};
  Object.keys(cookieOptions).forEach((key) => {
    options[key] = cookieOptions[key];
  });
  options['max-age'] = maxAge;
  return options;
}

function refreshTouch(prefix, stored) {
  Object.keys(stored).forEach((field) => writeCookie(prefix + field, stored[field]));
}

function deleteStaleFields(prefix, stored, touch) {
  const deleteOptions = getCookieOptionsWithMaxAge(0);
  Object.keys(stored).forEach((field) => {
    if (field === 'ts' || touch[field] || touch.clickIds[field]) return;
    setCookie(prefix + field, '', deleteOptions, noEncodeCookie);
  });
}

function getPageReferrer() {
  return data.referrerSource === 'page_referrer_default'
    ? getEventData('page_referrer')
    : data.referrerSource;
}

function getClickIdConfig() {
  const rows = getType(data.clickIds) === 'array' ? data.clickIds : DEFAULT_CLICK_IDS;
  const config = [];
  rows.forEach((row) => {
    const param = row && row.param ? makeString(row.param).trim() : '';
    if (!param) return;
    const lifetimeDays = makeInteger(row.lifetimeDays);
    config.push({
      param: param,
      lifetimeDays: lifetimeDays > 0 ? lifetimeDays : DEFAULT_CLICK_ID_LIFETIME_DAYS
    });
  });
  return config;
}

function getTouchFieldNames(clickIdConfig) {
  return TOUCH_FIELDS.concat(['ts'], clickIdConfig.map((clickId) => clickId.param));
}

function getPaidClickIdChannel(url, clickIdConfig) {
  for (let i = 0; i < clickIdConfig.length; i++) {
    const param = clickIdConfig[i].param;
    if (CLICK_ID_INFERENCE[param] && getSearchParam(url, param)) return CLICK_ID_INFERENCE[param];
  }
  return null;
}

function getSearchParam(url, name) {
  const value = url.searchParams[name];
  if (getType(value) === 'array') return value[0] ? makeString(value[0]) : '';
  return value ? makeString(value) : '';
}

function getReferrerTouch(url, referrer) {
  if (!referrer || !referrer.hostname) return null;
  const hostname = referrer.hostname;
  if (data.ignoreReferrerExpression && hostname.match(data.ignoreReferrerExpression)) return null;
  if (isOwnHostname(hostname, url.hostname)) return null;
  if (data.searchEngineExpression && hostname.match(data.searchEngineExpression)) {
    return { source: hostname.replace('www.', '').split('.')[0], medium: 'organic' };
  }
  if (data.excludeReferrerExpression && hostname.match(data.excludeReferrerExpression)) return null;
  return { source: hostname, medium: 'referral' };
}

function getCurrentTouch(url, referrer, clickIdConfig) {
  const touch = { clickIds: {} };
  let hasSignal = false;

  UTM_TOUCH_FIELDS.forEach((field) => {
    touch[field] = getSearchParam(url, 'utm_' + field);
    if (touch[field]) hasSignal = true;
  });

  let inferred;
  clickIdConfig.forEach((clickId) => {
    const value = getSearchParam(url, clickId.param);
    if (!value) return;
    touch.clickIds[clickId.param] = value;
    hasSignal = true;
    if (!inferred) inferred = CLICK_ID_INFERENCE[clickId.param];
  });

  const referrerTouch = getReferrerTouch(url, referrer);
  if (!hasSignal && !referrerTouch) return null;

  if (!touch.source && !touch.medium) {
    const fallback = inferred || referrerTouch;
    if (fallback) {
      touch.source = fallback.source;
      touch.medium = fallback.medium;
    }
  }

  touch.landing_page = data.keepLandingPageQuery ? url.href.split('#')[0] : stripQuery(url.href);
  touch.referrer = referrerTouch ? stripQuery(referrer.href) : '';
  return touch;
}

function getDirectTouch(url) {
  const touch = { clickIds: {}, source: '(direct)', medium: '(none)', referrer: '' };
  ['campaign', 'term', 'content', 'id'].forEach((field) => {
    touch[field] = '';
  });
  touch.landing_page = data.keepLandingPageQuery ? url.href.split('#')[0] : stripQuery(url.href);
  return touch;
}

function stripQuery(url) {
  return url.split('#')[0].split('?')[0];
}

function readTouch(prefix, fieldNames) {
  const stored = {};
  fieldNames.forEach((field) => {
    const value = getCookieValue(prefix + field);
    if (value) stored[field] = value;
  });
  return stored;
}

function writeTouch(prefix, touch, timestamp, clickIdConfig) {
  TOUCH_FIELDS.forEach((field) => {
    if (touch[field]) writeCookie(prefix + field, touch[field]);
  });
  clickIdConfig.forEach((clickId) => {
    const value = touch.clickIds[clickId.param];
    if (value) writeCookie(prefix + clickId.param, value);
  });
  writeCookie(prefix + 'ts', makeString(timestamp));
}

function isUIFieldTrue(field) {
  return [true, 'true'].indexOf(field) !== -1;
}

function isConsentGivenOrNotRequired(data, eventData) {
  if (data.consent !== 'required') return true;

  if (eventData.consent_state) {
    return data.consentStatusParameters.every((d) => !!eventData.consent_state[d.parameter]);
  }

  const gcsPositionMapping = { analytics_storage: 3, ad_storage: 2 };
  const xGaGcs = eventData['x-ga-gcs'] || ''; // x-ga-gcs is a string like "G110"
  return data.consentStatusParameters.every((d) => xGaGcs[gcsPositionMapping[d.parameter]] === '1');
}
