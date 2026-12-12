import { useState } from "react";
import type { BeerCheckin, ExploreLocation } from "../api/explore";
import { safeImageUrl } from "../utils/explorer";

export function locationLabel(location: ExploreLocation) {
  return [location.city, location.state, location.country]
    .filter(Boolean)
    .join(", ");
}
export function UntappdLink({
  url,
  children,
}: {
  url: string | null;
  children: string;
}) {
  // Server-generated canonical links only; imported text is never a link target.
  if (!url || !/^https:\/\/untappd\.com\/(beer|c)\/[1-9][0-9]*$/.test(url))
    return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
function HistoryPhoto({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  const safe = safeImageUrl(url);
  return !safe || failed ? (
    <p className="beer-photo-unavailable">Check-in photo unavailable</p>
  ) : (
    <img
      className="beer-checkin-photo"
      src={safe}
      alt="Imported check-in photo"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}
export function CheckinDetails({ item }: { item: BeerCheckin }) {
  return (
    <>
      {item.comment && <p className="beer-checkin-comment">{item.comment}</p>}
      {(item.serving_type || item.venue || item.purchase_venue) && (
        <dl className="beer-checkin-metadata">
          {item.serving_type && (
            <div>
              <dt>Serving</dt>
              <dd>{item.serving_type}</dd>
            </div>
          )}
          {item.venue && (
            <div>
              <dt>Check-in venue</dt>
              <dd>
                {item.venue.name}
                {locationLabel(item.venue) && (
                  <span>{locationLabel(item.venue)}</span>
                )}
              </dd>
            </div>
          )}
          {item.purchase_venue && (
            <div>
              <dt>Purchased at</dt>
              <dd>{item.purchase_venue}</dd>
            </div>
          )}
        </dl>
      )}
      {item.photo_url && (
        <HistoryPhoto key={item.photo_url} url={item.photo_url} />
      )}
      <UntappdLink url={item.untappd_url}>
        View original check-in on Untappd ↗
      </UntappdLink>
    </>
  );
}
