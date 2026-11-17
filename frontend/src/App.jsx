// Root Application Component wiring Context Providers & MainLayout

import React from 'react';
import { AuthProvider } from './context/AuthContext';
import { RulesProvider } from './context/RulesContext';
import { PreferencesProvider } from './context/PreferencesContext';
import { ModalProvider } from './context/ModalContext';
import { OrgStoreProvider } from './context/OrgStoreContext';
import MainLayout from './layouts/MainLayout';

export default function App() {
  return (
    <PreferencesProvider>
      <AuthProvider>
        <RulesProvider>
          <ModalProvider>
            <OrgStoreProvider>
              <MainLayout />
            </OrgStoreProvider>
          </ModalProvider>
        </RulesProvider>
      </AuthProvider>
    </PreferencesProvider>
  );
}
