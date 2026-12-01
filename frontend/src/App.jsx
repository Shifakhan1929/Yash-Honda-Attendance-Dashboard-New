// Root Application Component wiring Context Providers & MainLayout

import React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';
import { AuthProvider } from './context/AuthContext';
import { RulesProvider } from './context/RulesContext';
import { PreferencesProvider } from './context/PreferencesContext';
import { ModalProvider } from './context/ModalContext';
import { OrgStoreProvider } from './context/OrgStoreContext';
import MainLayout from './layouts/MainLayout';

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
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
    </QueryClientProvider>
  );
}
