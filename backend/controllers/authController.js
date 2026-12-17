const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Employee = require('../models/Employee');
const emailService = require('../services/emailService');
const { getJwtSecret } = require('../utils/jwtSecret');

// Générer un mot de passe aléatoire
const generateRandomPassword = () => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let password = '';
  for (let i = 0; i < 8; i++) {
    password += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return password;
};

// Envoyer un mot de passe à un salarié
const sendPasswordToEmployee = async (req, res) => {
  try {
    const { id } = req.params;
    
    console.log('🔐 Envoi de mot de passe pour l\'employé:', id);
    
    // Récupérer l'employé avec le mot de passe
    const employee = await Employee.findById(id).select('+password');
    
    if (!employee) {
      return res.status(404).json({
        success: false,
        error: 'Employé non trouvé'
      });
    }

    if (employee.isActive === false) {
      return res.status(400).json({
        success: false,
        error: 'Ce salarié est désactivé'
      });
    }
    
    if (!employee.email) {
      return res.status(400).json({
        success: false,
        error: 'Aucun email configuré pour cet employé'
      });
    }
    
    // Générer un nouveau mot de passe
    const newPassword = generateRandomPassword();
    
    // Hasher le mot de passe
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(newPassword, saltRounds);
    
    // Mettre à jour l'employé avec le nouveau mot de passe
    employee.password = hashedPassword;
    await employee.save();
    
    console.log('✅ Mot de passe généré et hashé pour:', employee.name);
    
    // Envoyer l'email avec le mot de passe
    try {
      // Vérifier une dernière fois que employee.email est bien défini
      const employeeEmailToSend = employee.email;
      if (!employeeEmailToSend) {
        console.error('❌ employee.email est undefined !', {
          employeeId: employee._id,
          employeeName: employee.name,
          employeeEmail: employee.email,
          employeeObject: JSON.stringify(employee, null, 2)
        });
        return res.status(400).json({
          success: false,
          error: 'Aucun email configuré pour cet employé. Veuillez configurer un email avant d\'envoyer le mot de passe.'
        });
      }
      
      console.log('📧 Envoi email avec les paramètres:', {
        employeeName: employee.name || 'undefined',
        employeeEmail: employeeEmailToSend || 'undefined',
        hasPassword: !!newPassword,
        loginUrl: process.env.CORS_ORIGIN && process.env.CORS_ORIGIN.includes('/lon') 
          ? 'https://www.filmara.fr/lon/salarie-connexion.html'
          : 'https://www.filmara.fr/plan/salarie-connexion.html'
      });
      
      await emailService.sendEmployeePassword({
        employeeName: employee.name || 'Employé',
        employeeEmail: employeeEmailToSend,
        password: newPassword,
        loginUrl: process.env.CORS_ORIGIN && process.env.CORS_ORIGIN.includes('/lon') 
          ? 'https://www.filmara.fr/lon/salarie-connexion.html'
          : 'https://www.filmara.fr/plan/salarie-connexion.html'
      });
      
      console.log('✅ Email envoyé à:', employeeEmailToSend);
      
      res.json({
        success: true,
        message: `Mot de passe envoyé à ${employeeEmailToSend}`,
        email: employeeEmailToSend
      });
      
    } catch (emailError) {
      console.error('❌ Erreur envoi email:', emailError);
      res.status(500).json({
        success: false,
        error: 'Erreur lors de l\'envoi de l\'email'
      });
    }
    
  } catch (error) {
    console.error('❌ Erreur sendPasswordToEmployee:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur lors de l\'envoi du mot de passe'
    });
  }
};

// Connexion d'un salarié
const employeeLogin = async (req, res) => {
  try {
    const { email, password } = req.body;
    
    console.log('🔐 Tentative de connexion salarié:', email);
    
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Email et mot de passe requis'
      });
    }
    
    // Récupérer l'employé avec le mot de passe
    const employee = await Employee.findOne({ 
      email: email.toLowerCase(),
      isActive: true 
    }).select('+password');
    
    if (!employee) {
      return res.status(401).json({
        success: false,
        error: 'Email ou mot de passe incorrect'
      });
    }
    
    if (!employee.password) {
      return res.status(401).json({
        success: false,
        error: 'Aucun mot de passe configuré. Contactez votre administrateur.'
      });
    }
    
    // Vérifier le mot de passe
    const isPasswordValid = await bcrypt.compare(password, employee.password);
    
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        error: 'Email ou mot de passe incorrect'
      });
    }
    
    // Générer un token JWT
    const token = jwt.sign(
      { 
        employeeId: employee._id.toString(),
        email: employee.email,
        name: employee.name,
        role: 'employee'
      },
      getJwtSecret(),
      { expiresIn: '7d' }
    );
    
    console.log('✅ Connexion réussie pour:', employee.name);
    
    res.json({
      success: true,
      message: 'Connexion réussie',
      token,
      employee: {
        id: employee._id,
        name: employee.name,
        email: employee.email,
        role: employee.role
      }
    });
    
  } catch (error) {
    console.error('❌ Erreur employeeLogin:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur lors de la connexion'
    });
  }
};

// Connexion admin (pour l'interface React)
const adminLogin = async (req, res) => {
  try {
    const { password } = req.body;
    
    console.log('🔐 Tentative de connexion admin');
    
    // Récupérer l'utilisateur admin depuis la base de données
    const User = require('../models/User');
    const adminUser = await User.findOne({ 
      username: 'admin',
      role: 'admin',
      isActive: true 
    });
    
    if (!adminUser) {
      return res.status(404).json({
        success: false,
        error: 'Utilisateur administrateur non trouvé'
      });
    }
    
    // Vérification bcrypt (avec migration automatique des anciens mdp en clair)
    const isAdminPasswordValid = await adminUser.comparePassword(password);
    if (!isAdminPasswordValid) {
      return res.status(401).json({
        success: false,
        error: 'Mot de passe administrateur incorrect'
      });
    }
    
    // Générer un token JWT pour admin
    const token = jwt.sign(
      { 
        userId: adminUser._id.toString(),
        email: 'admin@boulangerie.fr',
        name: adminUser.name,
        role: 'admin'
      },
      getJwtSecret(),
      { expiresIn: '7d' }
    );
    
    console.log('✅ Connexion admin réussie');
    
    res.json({
      success: true,
      message: 'Connexion réussie',
      token,
      user: {
        id: adminUser._id.toString(),
        name: adminUser.name,
        email: 'admin@boulangerie.fr',
        role: 'admin',
        permissions: adminUser.permissions || ['all']
      }
    });
    
  } catch (error) {
    console.error('❌ Erreur adminLogin:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur lors de la connexion'
    });
  }
};

const RESPONSABLE_PERMISSIONS = [
  'view_planning',
  'view_absences',
  'view_sales_stats',
  'view_meal_expenses',
  'view_km_expenses',
  'view_reports'
];

// Connexion responsable (pour l'interface React)
const responsableLogin = async (req, res) => {
  try {
    const { password } = req.body;
    const User = require('../models/User');
    const responsableUser = await User.findOne({
      username: 'responsable',
      role: 'responsable',
      isActive: true
    });

    if (!responsableUser) {
      return res.status(404).json({
        success: false,
        error: 'Mot de passe responsable non défini. Définissez-le dans Paramètres.'
      });
    }

    const isValid = await responsableUser.comparePassword(password);
    if (!isValid) {
      return res.status(401).json({
        success: false,
        error: 'Mot de passe responsable incorrect'
      });
    }

    const token = jwt.sign(
      {
        userId: responsableUser._id.toString(),
        email: 'responsable@boulangerie.fr',
        name: responsableUser.name,
        role: 'responsable'
      },
      getJwtSecret(),
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Connexion réussie',
      token,
      user: {
        id: responsableUser._id.toString(),
        name: responsableUser.name || 'Responsable',
        email: 'responsable@boulangerie.fr',
        role: 'responsable',
        permissions: responsableUser.permissions?.length
          ? responsableUser.permissions
          : RESPONSABLE_PERMISSIONS
      }
    });
  } catch (error) {
    console.error('❌ Erreur responsableLogin:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur lors de la connexion'
    });
  }
};

// Connexion salarié (pour l'interface React)
const employeeLoginReact = async (req, res) => {
  try {
    const { password } = req.body;
    
    console.log('🔐 Tentative de connexion salarié (React)');
    
    // Récupérer l'utilisateur salarié depuis la base de données
    const User = require('../models/User');
    const employeeUser = await User.findOne({ 
      username: 'salarie',
      role: 'employee',
      isActive: true 
    });
    
    if (!employeeUser) {
      return res.status(404).json({
        success: false,
        error: 'Utilisateur salarié non trouvé'
      });
    }
    
    // Vérification bcrypt (avec migration automatique des anciens mdp en clair)
    const isEmployeePasswordValid = await employeeUser.comparePassword(password);
    if (!isEmployeePasswordValid) {
      return res.status(401).json({
        success: false,
        error: 'Mot de passe salarié incorrect'
      });
    }
    
    // Générer un token JWT pour salarié
    const token = jwt.sign(
      { 
        userId: employeeUser._id.toString(),
        email: 'salarie@boulangerie.fr',
        name: employeeUser.name,
        role: 'employee'
      },
      getJwtSecret(),
      { expiresIn: '7d' }
    );
    
    console.log('✅ Connexion salarié réussie');
    
    res.json({
      success: true,
      message: 'Connexion réussie',
      token,
      user: {
        id: employeeUser._id.toString(),
        name: employeeUser.name,
        email: 'salarie@boulangerie.fr',
        role: 'employee',
        permissions: employeeUser.permissions || [
          'view_planning',
          'view_absences',
          'view_sales_stats',
          'view_meal_expenses',
          'view_km_expenses'
        ]
      }
    });
    
  } catch (error) {
    console.error('❌ Erreur employeeLoginReact:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur lors de la connexion'
    });
  }
};

// Récupérer les informations de l'employé connecté
const getEmployeeProfile = async (req, res) => {
  try {
    const employeeId = req.employeeId; // Défini par le middleware d'authentification
    
    const employee = await Employee.findById(employeeId);
    
    if (!employee) {
      return res.status(404).json({
        success: false,
        error: 'Employé non trouvé'
      });
    }

    if (employee.isActive === false) {
      return res.status(401).json({
        success: false,
        error: 'Compte salarié désactivé',
        deactivated: true
      });
    }
    
    res.json({
      success: true,
      employee: {
        id: employee._id,
        name: employee.name,
        email: employee.email,
        role: employee.role,
        contractType: employee.contractType,
        mutuelle: employee.mutuelle || 'Oui Entreprise'
      }
    });
    
  } catch (error) {
    console.error('❌ Erreur getEmployeeProfile:', error);
    res.status(500).json({
      success: false,
      error: 'Erreur serveur'
    });
  }
};

// Changer le mot de passe d'un salarié
const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const employeeId = req.user.id || req.employeeId; // ID de l'employé connecté
    
    console.log('🔍 req.user:', req.user);
    console.log('🔍 req.employeeId:', req.employeeId);
    console.log(`🔐 Changement de mot de passe pour l'employé: ${employeeId}`);
    
    // Vérifier que l'ID de l'employé est défini
    if (!employeeId) {
      console.error('❌ ID employé non défini dans le token');
      return res.status(401).json({
        success: false,
        message: 'Token d\'authentification invalide'
      });
    }
    
    // Validation des données
    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Mot de passe actuel et nouveau mot de passe requis'
      });
    }
    
    if (newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Le nouveau mot de passe doit contenir au moins 6 caractères'
      });
    }
    
    // Récupérer l'employé avec le mot de passe
    const employee = await Employee.findById(employeeId).select('+password');
    if (!employee) {
      return res.status(404).json({
        success: false,
        message: 'Employé non trouvé'
      });
    }

    if (employee.isActive === false) {
      return res.status(401).json({
        success: false,
        message: 'Compte salarié désactivé',
        deactivated: true
      });
    }
    
    console.log('🔍 Employé trouvé:', employee.name, 'Password défini:', !!employee.password);
    
    // Vérifier le mot de passe actuel
    const isCurrentPasswordValid = await bcrypt.compare(currentPassword, employee.password);
    if (!isCurrentPasswordValid) {
      return res.status(400).json({
        success: false,
        message: 'Mot de passe actuel incorrect'
      });
    }
    
    // Hasher le nouveau mot de passe
    const saltRounds = 10;
    const hashedNewPassword = await bcrypt.hash(newPassword, saltRounds);
    
    // Mettre à jour le mot de passe
    employee.password = hashedNewPassword;
    await employee.save();
    
    console.log(`✅ Mot de passe changé avec succès pour: ${employee.name}`);
    
    res.json({
      success: true,
      message: 'Mot de passe changé avec succès'
    });
    
  } catch (error) {
    console.error('❌ Erreur lors du changement de mot de passe:', error);
    res.status(500).json({
      success: false,
      message: 'Erreur interne du serveur',
      error: error.message
    });
  }
};

/**
 * Connexion par code vendeuse (3 chiffres, champ saleCode Employee) — même JWT que connexion salarié nominative.
 */
const loginBySaleCode = async (req, res) => {
  try {
    const raw = req.body.saleCode ?? req.body.code;
    const digits = String(raw ?? '').replace(/\D/g, '').slice(0, 3);
    if (digits.length !== 3) {
      return res.status(400).json({ success: false, error: 'Saisissez les 3 chiffres du code vendeuse' });
    }
    const saleCode = digits.padStart(3, '0');

    const Employee = require('../models/Employee');
    const employee = await Employee.findOne({ saleCode, isActive: true });
    if (!employee) {
      return res.status(401).json({ success: false, error: 'Code vendeuse inconnu ou inactif' });
    }

    const rolesAvecCode = [
      'vendeuse',
      'apprenti',
      'Apprenti Vendeuse',
      'manager',
      'responsable',
      'responsable magasin',
      'responsable magasin adjointe'
    ];
    if (!rolesAvecCode.includes(employee.role)) {
      return res.status(403).json({ success: false, error: 'Ce code ne correspond pas à une vendeuse' });
    }

    const jwt = require('jsonwebtoken');
    const token = jwt.sign(
      {
        employeeId: employee._id.toString(),
        email: employee.email || '',
        name: employee.name,
        role: 'employee',
        saleCode
      },
      getJwtSecret(),
      { expiresIn: '7d' }
    );

    return res.json({
      success: true,
      message: 'Connexion réussie',
      token,
      user: {
        id: employee._id.toString(),
        name: employee.name,
        email: employee.email || '',
        role: 'employee',
        saleCode,
        permissions: [
          'view_planning',
          'view_absences',
          'view_sales_stats',
          'view_meal_expenses',
          'view_km_expenses'
        ]
      }
    });
  } catch (error) {
    console.error('❌ Erreur loginBySaleCode:', error);
    return res.status(500).json({ success: false, error: 'Erreur serveur lors de la connexion' });
  }
};

module.exports = {
  sendPasswordToEmployee,
  employeeLogin,
  adminLogin,
  employeeLoginReact,
  responsableLogin,
  loginBySaleCode,
  getEmployeeProfile,
  generateRandomPassword,
  changePassword
};