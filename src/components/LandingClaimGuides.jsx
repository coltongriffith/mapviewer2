import React from 'react';
import claimGuides from '../../shared/claimGuides.json';

// "Claim search by jurisdiction" on the homepage: one link per public claim
// registry guide. The list is shared/claimGuides.json, the same file the blog
// generator uses to link the guides to each other.
export default function LandingClaimGuides() {
  return (
    <section className="lm-proof-strip" id="claim-guides" data-section="claim-guides" aria-labelledby="lm-claim-guides-title">
      <div className="lm-section-inner">
        <div className="lm-company-heading">
          <div>
            <h2 className="lm-company-title" id="lm-claim-guides-title">Claim search by jurisdiction</h2>
            <p className="lm-proof-lead">How to search each public claim registry and map the results.</p>
          </div>
          <a className="lm-company-all" href={claimGuides.hub.href} data-track="Claim guides: All">Compare all registries <span aria-hidden="true">→</span></a>
        </div>
        <ul className="lm-ticker-list lm-guide-list">
          {claimGuides.guides.map((g) => (
            <li key={g.href}>
              <a href={g.href} data-track={`Claim guide: ${g.label}`}>
                <span className="lm-company-name">{g.label}</span>
                <span className="lm-company-meta">{g.registry}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
