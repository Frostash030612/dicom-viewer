//Generic独立沙盒外壳

import React from 'react';
import ReactDOM from 'react-dom/client';
import { GenericSandboxApp } from './GenericSandboxApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <GenericSandboxApp />
  </React.StrictMode>
);
