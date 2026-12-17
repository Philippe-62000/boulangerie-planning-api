const mongoose = require('mongoose');

const menuPermissionsSchema = new mongoose.Schema({
  menuId: {
    type: String,
    required: true,
    unique: true
  },
  menuName: {
    type: String,
    required: true
  },
  menuPath: {
    type: String,
    required: true
  },
  isVisibleToAdmin: {
    type: Boolean,
    default: true
  },
  isVisibleToEmployee: {
    type: Boolean,
    default: false
  },
  isVisibleToResponsable: {
    type: Boolean,
    default: false
  },
  requiredPermissions: [{
    type: String,
    enum: [
      'all',
      'view_planning',
      'view_absences', 
      'view_sales_stats',
      'view_meal_expenses',
      'view_km_expenses',
      'manage_employees',
      'manage_parameters',
      'manage_planning',
      'view_reports',
      'view_ambassadeur'
    ]
  }],
  isActive: {
    type: Boolean,
    default: true
  },
  order: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

// Méthode statique pour créer les permissions de menu par défaut
menuPermissionsSchema.statics.createDefaultPermissions = async function() {
  try {
    const defaultMenus = [
      {
        menuId: 'dashboard',
        menuName: 'Tableau de bord',
        menuPath: '/dashboard',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: ['all'],
        order: 0
      },
      {
        menuId: 'planning',
        menuName: 'Planning',
        menuPath: '/planning',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: ['view_planning'],
        order: 1
      },
      {
        menuId: 'staff-planning',
        menuName: 'Planning salariés',
        menuPath: '/staff-planning',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: ['view_planning'],
        order: 1.2
      },
      {
        menuId: 'employees',
        menuName: 'Gestion des salariés',
        menuPath: '/employees',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_employees'],
        order: 2
      },
      {
        menuId: 'constraints',
        menuName: 'Contraintes hebdomadaires',
        menuPath: '/constraints',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_planning'],
        order: 3
      },
      {
        menuId: 'absences',
        menuName: 'État des absences',
        menuPath: '/absences',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: ['view_absences'],
        order: 4
      },
      {
        menuId: 'sales-stats',
        menuName: 'Stats Vente',
        menuPath: '/sales-stats',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: ['view_sales_stats'],
        order: 5
      },
      {
        menuId: 'message-vente',
        menuName: 'Message',
        menuPath: '/message-vente',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 5.1
      },
      {
        menuId: 'notes-de-service',
        menuName: 'Note de service',
        menuPath: '/notes-de-service',
        isVisibleToAdmin: false,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 5.2
      },
      {
        menuId: 'suivi-poste',
        menuName: 'Suivi poste de travail',
        menuPath: '/suivi-poste',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 5.25
      },
      {
        menuId: 'parameters',
        menuName: 'Paramètres',
        menuPath: '/parameters',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_parameters'],
        order: 6
      },
      {
        menuId: 'stocks',
        menuName: 'Stocks',
        menuPath: '/stocks',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_parameters'],
        order: 6.5
      },
      {
        menuId: 'positive',
        menuName: 'Positive (comptage IA)',
        menuPath: '/positive',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 6.6
      },
      {
        menuId: 'commande-tgt',
        menuName: 'Commande TGT',
        menuPath: '/commande-tgt',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 6.65
      },
      {
        menuId: 'stocks-tgt',
        menuName: 'Stocks TGT',
        menuPath: '/stocks-tgt',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 6.64
      },
      {
        menuId: 'commande-millange',
        menuName: "Commande Mill'Ange",
        menuPath: '/commande-millange',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 6.651
      },
      {
        menuId: 'stocks-millange',
        menuName: "Stocks Mill'Ange",
        menuPath: '/stocks-millange',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 6.641
      },
      {
        menuId: 'stocks-boissons',
        menuName: 'Boisson & Emballages',
        menuPath: '/stocks-boissons',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: [],
        order: 6.642
      },
      {
        menuId: 'employee-status',
        menuName: 'État Salariés',
        menuPath: '/employee-status',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['view_reports'],
        order: 7
      },
      {
        menuId: 'meal-expenses',
        menuName: 'Frais Repas',
        menuPath: '/meal-expenses',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: ['view_meal_expenses'],
        order: 8
      },
      {
        menuId: 'km-expenses',
        menuName: 'Frais KM',
        menuPath: '/km-expenses',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: ['view_km_expenses'],
        order: 9
      },
      {
        menuId: 'employee-status-print',
        menuName: 'Imprimer État',
        menuPath: '/employee-status-print',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['view_reports'],
        order: 10
      },
      {
        menuId: 'sick-leave-management',
        menuName: 'Gestion des Arrêts Maladie',
        menuPath: '/sick-leave-management',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_employees'],
        order: 11
      },
      {
        menuId: 'mutuelle-management',
        menuName: 'Gestion des Mutuelles',
        menuPath: '/mutuelle-management',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_employees'],
        order: 11.5
      },
      {
        menuId: 'vacation-management',
        menuName: 'Gestion des Congés',
        menuPath: '/vacation-management',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_employees'],
        order: 12
      },
      {
        menuId: 'ticket-restaurant',
        menuName: 'Ticket restaurant',
        menuPath: '/ticket-restaurant',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['view_meal_expenses'],
        order: 13
      },
      {
        menuId: 'advance-requests',
        menuName: 'Demandes d\'Acompte',
        menuPath: '/advance-requests',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_employees'],
        order: 13
      },
      {
        menuId: 'recup',
        menuName: 'Heures de récup',
        menuPath: '/recup',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 14
      },
      {
        menuId: 'planning-imperative',
        menuName: 'Impératif de Planning',
        menuPath: '/planning-imperative',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 14.2
      },
      {
        menuId: 'primes',
        menuName: 'Primes',
        menuPath: '/primes',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_employees'],
        order: 15
      },
      {
        menuId: 'ambassadeur',
        menuName: 'Ambassadeur',
        menuPath: '/ambassadeur',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['view_ambassadeur'],
        order: 16
      },
      {
        menuId: 'commandes-en-ligne',
        menuName: 'Commandes en ligne',
        menuPath: '/commandes-en-ligne',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 17
      },
      {
        menuId: 'commande-livraison',
        menuName: 'Commande livraison',
        menuPath: '/commande-livraison',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 17.5
      },
      {
        menuId: 'commande-mail',
        menuName: 'Commande mail',
        menuPath: '/commande-mail',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 17.6
      },
      {
        menuId: 'product-exchanges',
        menuName: 'Échanges entre boulangeries',
        menuPath: '/product-exchanges',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_employees'],
        order: 18
      },
      {
        menuId: 'frais-km-responsable',
        menuName: 'Frais KM Responsable',
        menuPath: '/frais-km-responsable',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_parameters'],
        order: 19
      },
      {
        menuId: 'plateaux-repas',
        menuName: 'Plateaux repas',
        menuPath: '/plateaux-repas',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['view_plateaux_repas'],
        order: 20
      },
      {
        menuId: 'chorus',
        menuName: 'Chorus',
        menuPath: '/chorus',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_parameters'],
        order: 21
      },
      {
        menuId: 'compte-client-depots',
        menuName: 'Dépôts compte client',
        menuPath: '/compte-client-depots',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_parameters'],
        order: 21.5
      },
      {
        menuId: 'vehicle',
        menuName: 'Véhicule',
        menuPath: '/vehicle',
        isVisibleToAdmin: true,
        isVisibleToEmployee: false,
        requiredPermissions: ['manage_parameters'],
        order: 22
      },
      {
        menuId: 'merieux',
        menuName: 'Mérieux',
        menuPath: '/merieux',
        isVisibleToAdmin: true,
        isVisibleToEmployee: true,
        requiredPermissions: [],
        order: 23
      }
    ];

    const ensureMenuExists = async (menuConfig) => {
      const {
        menuId,
        menuName,
        menuPath,
        isVisibleToAdmin = true,
        isVisibleToEmployee = false,
        isVisibleToResponsable = false,
        requiredPermissions = [],
        order = 0
      } = menuConfig;

      // $set : mis à jour à chaque sync (menuName, menuPath, etc.)
      // $setOnInsert : uniquement à la création - préserve isVisibleToAdmin/isVisibleToEmployee
      // des choix de l'admin dans Parameters (sinon chaque redémarrage réinitialisait les permissions)
      const result = await this.findOneAndUpdate(
        { menuId },
        {
          $set: {
            menuName,
            menuPath,
            requiredPermissions,
            order,
            isActive: true
          },
          $setOnInsert: {
            isVisibleToAdmin,
            isVisibleToEmployee,
            isVisibleToResponsable
          }
        },
        { upsert: true, new: true, includeResultMetadata: true }
      );
      if (result.lastErrorObject?.upserted) {
        console.log(`✅ Menu ${menuId} créé`);
      }
    };

    for (const menuConfig of defaultMenus) {
      await ensureMenuExists(menuConfig);
    }
  } catch (error) {
    console.error('❌ Erreur lors de la création des permissions de menu:', error);
  }
};

module.exports = mongoose.model('MenuPermissions', menuPermissionsSchema);
