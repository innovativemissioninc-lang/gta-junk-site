#!/usr/bin/env bash
# Blocks a deploy if any page loads tracking code or Google embeds outside the consent loader.
# Rule: trackers (Google tag, Meta Pixel, TikTok, Clarity, Hotjar, LinkedIn) and Google Maps/YouTube embeds
# may only load after the visitor clicks Accept (window.gtjLoadTags / data-consent-src).
set -u
cd "$(dirname "$0")"
fail=0
files=$(find . -name '*.html' -not -path '*/node_modules/*' -not -path './.netlify/*' -not -path './.git/*' -not -path './crm/*')
for f in $files; do
  hits=$(grep -nE '<script[^>]+src="https?://(www\.googletagmanager\.com|connect\.facebook\.net|analytics\.tiktok\.com|www\.clarity\.ms|static\.hotjar\.com|snap\.licdn\.com)|<iframe[^>]+ src="https?://(maps\.google\.com|www\.google\.com/maps|www\.youtube\.com|www\.youtube-nocookie\.com)' "$f")
  if [ -n "$hits" ]; then echo "CONSENT FAIL $f: tracker or embed loads without consent:"; echo "$hits" | cut -c1-200; fail=1; fi
  if grep -qE "gtag\('config'|fbq\('init'" "$f" && ! grep -q "window.gtjLoadTags = function" "$f"; then
    echo "CONSENT FAIL $f: tracker config outside the consent loader"; fail=1; fi
  if grep -q "__gtjTags" "$f" && ! grep -q 'id="ckbar"' "$f"; then
    echo "CONSENT FAIL $f: page has the tag loader but no Accept/Decline bar"; fail=1; fi
done
if grep -rqE "var META = '[^']+'" --include=*.html . && grep -qE "There is no Meta Pixel|do not put the Meta Pixel" privacy/index.html; then
  echo "CONSENT FAIL: Meta Pixel ID is set but the privacy policy still says there is no Meta Pixel"; fail=1; fi
[ $fail -eq 0 ] && echo "OK — consent check passed: no trackers or Google embeds load before Accept."
exit $fail
