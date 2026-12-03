const getEventData = require('getEventData');
const getAllEventData = require('getAllEventData');
const getCookieValues = require('getCookieValues');
const decodeUriComponent = require('decodeUriComponent');
const encodeUriComponent = require('encodeUriComponent');
const setCookie = require('setCookie');
const parseUrl = require('parseUrl');
const makeString = require('makeString');
const makeInteger = require('makeInteger');

/*==============================================================================
==============================================================================*/

const BROWSER_COOKIE_SIZE_LIMIT = 4096;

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

const channelFlow = trimChannelFlow(getChannelFlow());

if (!channelFlow) {
  return data.gtmOnFailure();
}

const cookieOptions = {
  domain: data.cookieDomain || 'auto',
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

  const parsedReferrer = parseUrl(
    data.referrerSource === 'page_referrer_default'
      ? getEventData('page_referrer')
      : data.referrerSource
  );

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

  if (referrerHostname === parsedUrl.hostname) {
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

function writeCookie(name, value) {
  if (maxCookieSize && getCookieSize(name, value) > maxCookieSize) return;
  setCookie(name, value, cookieOptions, noEncodeCookie);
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
