import { createSharingMock, mockSharedUrl, ownerScenarios, recipientScenarios } from './mock';
import { ownerSharing } from './owner';
import './sharing.css';

import { OwnerSharingDialog as OwnerDialog } from './SharingDialog';
import type { ComponentProps } from 'react';

export function OwnerSharingDialog(props: Omit<ComponentProps<typeof OwnerDialog>, 'preview'>) {
  return <OwnerDialog {...props} preview={{
    sharedUrl: ({ fileId }) => mockSharedUrl(location.origin, fileId),
    manageFeedback: 'Manage access is simulated in this development preview.',
  }} />;
}
export { RecipientSharing } from './RecipientSharing';
export { recipientSharing } from './recipient';
export { withPublicDriveRetrieval } from './recipientProvider';
export { createSharingMock, isMockFile } from './mock';

export function createOwner(search: string) {
  const { service, account, publication } = createSharingMock(search);
  return ownerSharing(service, { account, publication });
}

export function ScenarioSelector() {
  return <main className="sharing-scenarios">
    <h1>Drive sharing scenarios</h1>
    <form action="/">
      <input type="hidden" name="drive-sharing" value="mock" />
      <label htmlFor="owner-scenario">Owner scenario</label>
      <select id="owner-scenario" name="owner">
        {ownerScenarios.map((scenario) => <option key={scenario}>{scenario}</option>)}
      </select>
      <button className="button-primary" type="submit">Open editor</button>
    </form>
    <form onSubmit={(event) => {
      event.preventDefault();
      const scenario = String(new FormData(event.currentTarget).get('recipient'));
      location.assign(mockSharedUrl(location.origin, scenario === 'malformed-link' ? '' : 'lastrm-mock-roadmap', scenario));
    }}>
      <label htmlFor="recipient-scenario">Recipient scenario</label>
      <select id="recipient-scenario" name="recipient" defaultValue="restricted">
        {recipientScenarios.map((scenario) => <option key={scenario}>{scenario}</option>)}
      </select>
      <button className="button-primary" type="submit">Open shared link</button>
    </form>
  </main>;
}
