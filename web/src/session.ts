import { reactive } from 'vue';
import { getPortalKey, setPortalKey, subscribePortalKey } from './api';
import type { RepositorySettings } from './types';

export const session = reactive({
  portalKey: getPortalKey(),
  repositories: [] as RepositorySettings[],
  selectedRepositoryId: '',
  authMessage: ''
});

subscribePortalKey(() => {
  session.portalKey = getPortalKey();
  if (!session.portalKey) {
    session.repositories = [];
    session.selectedRepositoryId = '';
  }
});

export function signInPortal(value: string) {
  session.authMessage = '';
  setPortalKey(value);
}

export function signOutPortal() {
  setPortalKey('');
  session.authMessage = '';
}

export function setSessionRepositories(repositories: RepositorySettings[]) {
  session.repositories = repositories;
}

export function selectSessionRepository(repositoryId: string) {
  session.selectedRepositoryId = repositoryId;
}
