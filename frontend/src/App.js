import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import './App.css';
import { AuthProvider, useAuth, isEmployeeBridgeSession } from './contexts/AuthContext';
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './pages/Login';
import EmployeeManagement from './pages/Employees';
import PlanningGenerator from './pages/Planning';
import StaffPlanning from './pages/StaffPlanning';
import ConstraintsManager from './pages/Constraints';
import Dashboard from './pages/Dashboard';
import SalesStats from './pages/SalesStats';
import AbsenceStatusPage from './pages/AbsenceStatusPage';
import MealExpenses from './pages/MealExpenses';
import KmExpenses from './pages/KmExpenses';
import Parameters from './pages/Parameters';
import EmployeeStatusPrint from './pages/EmployeeStatusPrint';
import Tutors from './pages/Tutors';
// import SickLeaveUpload from './pages/SickLeaveUpload'; // Non utilisé
import SickLeaveUploadStandalone from './pages/SickLeaveUploadStandalone';
import SickLeaveAdmin from './pages/SickLeaveAdmin';
import SickLeaveHome from './pages/SickLeaveHome';
import VacationRequestAdmin from './pages/VacationRequestAdmin';
import VacationPlanning from './pages/VacationPlanning';
import TicketRestaurant from './pages/TicketRestaurant';
import EmployeeDashboard from './pages/EmployeeDashboard';
import AdvanceRequests from './pages/AdvanceRequests';
import Recup from './pages/Recup';
import PlanningImperative from './pages/PlanningImperative';
import Primes from './pages/Primes';
import MutuelleManagement from './pages/MutuelleManagement';
import Ambassadeur from './pages/Ambassadeur';
import CommandesEnLigne from './pages/CommandesEnLigne';
import CommandeLivraisonEntreprises from './pages/CommandeLivraisonEntreprises';
import ProductExchanges from './pages/ProductExchanges';
import ResponsableKmExpenses from './pages/ResponsableKmExpenses';
import DeplacementStandalone from './pages/DeplacementStandalone';
import PlateauxRepas from './pages/PlateauxRepas';
import PlateauxRepasStandalone from './pages/PlateauxRepasStandalone';
import Chorus from './pages/Chorus';
import Vehicle from './pages/Vehicle';
import VehicleStandalone from './pages/VehicleStandalone';
import CompteClientStandalone from './pages/CompteClientStandalone';
import CompteClientDepots from './pages/CompteClientDepots';
import StandaloneMenu from './pages/StandaloneMenu';
import CamarisSemaineStandalone from './pages/CamarisSemaineStandalone';
import Stocks from './pages/Stocks';
import StocksFarinesStandalone from './pages/StocksFarinesStandalone';
import MenuPermissionGate from './components/MenuPermissionGate';
import Positive from './pages/Positive';
import CommandeTGT from './pages/CommandeTGT';
import CommandeMillAnge from './pages/CommandeMillAnge';
import StocksTGT from './pages/StocksTGT';
import StocksMillAnge from './pages/StocksMillAnge';
import StocksBoissons from './pages/StocksBoissons';
import MessageVente from './pages/MessageVente';
import MessageVenteHub from './pages/MessageVenteHub';
import ServiceNotesAdmin from './pages/ServiceNotesAdmin';
import ServiceNotesEmployee from './pages/ServiceNotesEmployee';
import WorkPostFollowup from './pages/WorkPostFollowup';
import ServiceNoteGate from './components/ServiceNoteGate';
import MerieuxDocuments from './pages/MerieuxDocuments';
import CommandeMail from './pages/CommandeMail';
import CommandeMailStandalone from './pages/CommandeMailStandalone';
import { getSiteBasename } from './config/site';

const AppContent = () => {
  const { user, loading } = useAuth();
  const location = useLocation();

  // Éviter le flash Login au refresh : attendre le chargement du user depuis localStorage
  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', fontSize: '1.2rem', color: '#666' }}>
        Chargement...
      </div>
    );
  }

  const base = getSiteBasename();
  const browserPath = window.location.pathname || '';
  if (/salarie-connexion/i.test(browserPath) && !/salarie-connexion\.html$/i.test(browserPath)) {
    window.location.replace(`${base}/salarie-connexion.html${window.location.search}`);
    return <div style={{ padding: 40, textAlign: 'center' }}>Ouverture de l’espace salarié…</div>;
  }
  if (/employee-dashboard/i.test(browserPath) && !/employee-dashboard\.html$/i.test(browserPath)) {
    window.location.replace(`${base}/employee-dashboard.html${window.location.search}`);
    return <div style={{ padding: 40, textAlign: 'center' }}>Ouverture de l’espace salarié…</div>;
  }

  if (user && isEmployeeBridgeSession(user)) {
    const onBridgePage = location.pathname === '/suivi-poste' || location.pathname.startsWith('/suivi-poste/');
    if (!onBridgePage) {
      window.location.replace(`${base}/employee-dashboard.html`);
      return <div style={{ padding: 40, textAlign: 'center' }}>Retour à votre espace salarié…</div>;
    }
  }

  if (!user) {
    return <Login />;
  }

  return (
      <div className="App">
      <Header />
      <div className="app-container">
        <Sidebar />
        <main className="app-main">
          <ServiceNoteGate />
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            } />
            <Route path="/merieux" element={
              <ProtectedRoute>
                <MerieuxDocuments />
              </ProtectedRoute>
            } />
            <Route path="/commande-mail" element={
              <ProtectedRoute>
                <CommandeMail />
              </ProtectedRoute>
            } />
            <Route path="/employees" element={
              <ProtectedRoute>
                <EmployeeManagement />
              </ProtectedRoute>
            } />
            <Route path="/constraints" element={
              <ProtectedRoute>
                <ConstraintsManager />
              </ProtectedRoute>
            } />
            <Route path="/planning" element={
              <ProtectedRoute requiredPermission="view_planning">
                <PlanningGenerator />
              </ProtectedRoute>
            } />
            <Route path="/staff-planning" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="staff-planning">
                  <StaffPlanning />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/sales-stats" element={
              <ProtectedRoute requiredPermission="view_sales_stats">
                <SalesStats />
              </ProtectedRoute>
            } />
            <Route path="/message-vente" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="message-vente">
                  <MessageVenteHub />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/message-vente/imprimer" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="message-vente">
                  <MessageVente />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/message-vente/diffuser" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="message-vente">
                  <ServiceNotesAdmin />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/notes-de-service" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="notes-de-service">
                  <ServiceNotesEmployee />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/suivi-poste" element={
              <ProtectedRoute>
                <WorkPostFollowup />
              </ProtectedRoute>
            } />
            <Route path="/absences" element={
              <ProtectedRoute requiredPermission="view_absences">
                <AbsenceStatusPage />
              </ProtectedRoute>
            } />
            <Route path="/meal-expenses" element={
              <ProtectedRoute requiredPermission="view_meal_expenses">
                <MealExpenses />
              </ProtectedRoute>
            } />
            <Route path="/km-expenses" element={
              <ProtectedRoute requiredPermission="view_km_expenses">
                <KmExpenses />
              </ProtectedRoute>
            } />
            <Route path="/parameters" element={
              <ProtectedRoute adminOnly={true}>
                <Parameters />
              </ProtectedRoute>
            } />
            <Route path="/stocks" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks">
                  <Stocks />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/positive" element={
              <ProtectedRoute>
                <Positive />
              </ProtectedRoute>
            } />
            <Route path="/commande-tgt" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="commande-tgt">
                  <CommandeTGT />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/stocks-tgt" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks-tgt">
                  <StocksTGT />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/stocks-tgt/historique" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks-tgt">
                  <StocksTGT />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/stocks-tgt/historique/:entryId" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks-tgt">
                  <StocksTGT />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/commande-millange" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="commande-millange">
                  <CommandeMillAnge />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/stocks-millange" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks-millange">
                  <StocksMillAnge />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/stocks-millange/historique" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks-millange">
                  <StocksMillAnge />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/stocks-millange/historique/:entryId" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks-millange">
                  <StocksMillAnge />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/stocks-boissons" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="stocks-boissons">
                  <StocksBoissons />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/employee-status-print" element={
              <ProtectedRoute>
                <EmployeeStatusPrint />
              </ProtectedRoute>
            } />
            <Route path="/tutors" element={
              <ProtectedRoute adminOnly={true}>
                <Tutors />
              </ProtectedRoute>
            } />
            <Route path="/sick-leave" element={<Navigate to="/plan/sick-leave" replace />} />
            <Route path="/plan/sick-leave" element={<SickLeaveHome />} />
            <Route path="/sick-leave-upload" element={<SickLeaveUploadStandalone />} />
            <Route path="/plan/sick-leave-upload" element={<SickLeaveUploadStandalone />} />
            <Route path="/sick-leave-management" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="sick-leave-management">
                  <SickLeaveAdmin />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/vacation-management" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="vacation-management">
                  <VacationRequestAdmin />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/vacation-planning" element={
              <ProtectedRoute>
                <VacationPlanning />
              </ProtectedRoute>
            } />
            <Route path="/ticket-restaurant" element={
              <ProtectedRoute>
                <TicketRestaurant />
              </ProtectedRoute>
            } />
            <Route path="/employee-dashboard" element={
              <ProtectedRoute>
                <EmployeeDashboard />
              </ProtectedRoute>
            } />
            <Route path="/advance-requests" element={
              <ProtectedRoute>
                <AdvanceRequests />
              </ProtectedRoute>
            } />
            <Route path="/recup" element={
              <ProtectedRoute>
                <Recup />
              </ProtectedRoute>
            } />
            <Route path="/planning-imperative" element={
              <ProtectedRoute>
                <PlanningImperative />
              </ProtectedRoute>
            } />
            <Route path="/primes" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="primes">
                  <Primes />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/mutuelle-management" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="mutuelle-management">
                  <MutuelleManagement />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/ambassadeur" element={
              <ProtectedRoute>
                <Ambassadeur />
              </ProtectedRoute>
            } />
            <Route path="/commandes-en-ligne" element={
              <ProtectedRoute>
                <CommandesEnLigne />
              </ProtectedRoute>
            } />
            <Route path="/commande-livraison" element={
              <ProtectedRoute>
                <CommandeLivraisonEntreprises />
              </ProtectedRoute>
            } />
            <Route path="/product-exchanges" element={
              <ProtectedRoute>
                <ProductExchanges />
              </ProtectedRoute>
            } />
            <Route path="/frais-km-responsable" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="frais-km-responsable">
                  <ResponsableKmExpenses />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/plateaux-repas" element={
              <ProtectedRoute>
                <PlateauxRepas />
              </ProtectedRoute>
            } />
            <Route path="/chorus" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="chorus">
                  <Chorus />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/vehicle" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="vehicle">
                  <Vehicle />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
            <Route path="/compte-client-depots" element={
              <ProtectedRoute>
                <MenuPermissionGate menuId="compte-client-depots">
                  <CompteClientDepots />
                </MenuPermissionGate>
              </ProtectedRoute>
            } />
          </Routes>
        </main>
      </div>
    </div>
  );
};

// Redirection complète (rechargement page) vers la page standalone - évite le mot de passe planning
const AmbassadeurStandaloneRedirect = () => {
  useEffect(() => {
    const base = window.location.pathname.startsWith('/lon') ? '/lon' : '/plan';
    window.location.replace(`${window.location.origin}${base}/ambassadeur-standalone.html`);
  }, []);
  return (
    <div style={{ padding: 40, textAlign: 'center', fontFamily: 'sans-serif' }}>
      Redirection vers la page Ambassadeur…
    </div>
  );
};

function App() {
  const getBasename = () => {
    // Basename déterminé de façon robuste (fallback localStorage si le préfixe disparaît au refresh)
    return getSiteBasename() || (import.meta.env.BASE_URL || '/plan');
  };

  return (
    <AuthProvider>
      <Router basename={getBasename()}>
        <Routes>
          <Route path="/ambassadeur-standalone" element={<AmbassadeurStandaloneRedirect />} />
          <Route path="/login" element={<Login />} />
          <Route path="/deplacement-standalone" element={<DeplacementStandalone />} />
          <Route path="/deplacement-standalone.html" element={<DeplacementStandalone />} />
          <Route path="/stocks-farines-standalone" element={<StocksFarinesStandalone />} />
          <Route path="/stocks-farines-standalone.html" element={<StocksFarinesStandalone />} />
          <Route path="/plateaux-repas-standalone" element={<PlateauxRepasStandalone />} />
          <Route path="/plateaux-repas-standalone.html" element={<PlateauxRepasStandalone />} />
          <Route path="/vehicle-standalone" element={<VehicleStandalone />} />
          <Route path="/vehicle-standalone.html" element={<VehicleStandalone />} />
          <Route path="/compte-client-standalone" element={<CompteClientStandalone />} />
          <Route path="/compte-client-standalone.html" element={<CompteClientStandalone />} />
          <Route path="/menu-standalone" element={<StandaloneMenu />} />
          <Route path="/menu-standalone.html" element={<StandaloneMenu />} />
          <Route path="/camaris-semaine-standalone" element={<CamarisSemaineStandalone />} />
          <Route path="/camaris-semaine-standalone.html" element={<CamarisSemaineStandalone />} />
          <Route path="/commande-mail-standalone" element={<CommandeMailStandalone />} />
          <Route path="/commande-mail-standalone.html" element={<CommandeMailStandalone />} />
          <Route path="/*" element={<AppContent />} />
        </Routes>
    </Router>
    </AuthProvider>
  );
}

export default App;

