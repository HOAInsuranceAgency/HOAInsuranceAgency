import React from 'react';
import {createRoot} from 'react-dom/client';
import '../../src/styles.css';
import ConnectedCommissionWorkspace from '../../src/features/commissions/connected/Workspace';
createRoot(document.getElementById('root')!).render(<React.StrictMode><ConnectedCommissionWorkspace/></React.StrictMode>);
