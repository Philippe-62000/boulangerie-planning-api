import React, { createContext, useContext, useState, useEffect } from 'react';
import { clearStoredTokens } from '../config/apiConfig';

const AuthContext = createContext();

/** Session ouverte depuis l'espace salarié (suivi de poste), pas depuis le mot de passe du site. */
export const isEmployeeBridgeSession = (user) => {
  if (!user || user.role !== 'employee' || user.sessionKind === 'site') return false;
  if (user.sessionKind === 'employee-bridge') return true;
  try {
    const data = JSON.parse(localStorage.getItem('employeeData') || 'null');
    if (data && data.name && user.name && String(data.name).trim() === String(user.name).trim()) {
      return true;
    }
  } catch {
    /* session illisible */
  }
  return false;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Vérifier si l'utilisateur est déjà connecté
    const savedUser = localStorage.getItem('userRole');
    console.log('🔐 Vérification utilisateur sauvegardé:', savedUser);
    
    if (savedUser) {
      try {
        const parsedUser = JSON.parse(savedUser);
        console.log('✅ Utilisateur récupéré:', parsedUser);
        setUser(parsedUser);
      } catch (error) {
        console.error('❌ Erreur lors du parsing des données utilisateur:', error);
        localStorage.removeItem('userRole');
      }
    } else {
      console.log('⚠️ Aucun utilisateur sauvegardé');
    }
    setLoading(false);
  }, []);

  const login = (userData) => {
    console.log('🔐 Connexion utilisateur:', userData);
    setUser(userData);
    localStorage.setItem('userRole', JSON.stringify(userData));
    console.log('✅ Utilisateur connecté et sauvegardé');
  };

  const logout = ({ keepPersonalEmployee = false } = {}) => {
    setUser(null);
    localStorage.removeItem('userRole');
    clearStoredTokens({ keepPersonalEmployee });
  };

  const hasPermission = (permission) => {
    if (!user) return false;
    if (user.permissions.includes('all')) return true;
    return user.permissions.includes(permission);
  };

  const isAdmin = () => {
    return user && user.role === 'admin';
  };

  const isEmployee = () => {
    return user && user.role === 'employee';
  };

  const isResponsable = () => {
    return user && user.role === 'responsable';
  };

  const value = {
    user,
    login,
    logout,
    hasPermission,
    isAdmin,
    isEmployee,
    isResponsable,
    loading
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
