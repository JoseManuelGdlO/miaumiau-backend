'use strict';

const CP_POR_CIUDAD = {
  Chihuahua: '31000',
  'Ciudad Juárez': '32000',
  'Ciudad Juarez': '32000',
  Culiacán: '80000',
  Culiacan: '80000',
  Durango: '34000',
  Guadalajara: '44100',
  Mazatlán: '82000',
  Mazatlan: '82000',
  Saltillo: '25000',
};

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('cities', 'codigo_postal_operaciones', {
      type: Sequelize.STRING(5),
      allowNull: true,
    });
    for (const [nombre, cp] of Object.entries(CP_POR_CIUDAD)) {
      await queryInterface.sequelize.query(
        'UPDATE cities SET codigo_postal_operaciones = :cp WHERE nombre = :nombre AND (codigo_postal_operaciones IS NULL OR codigo_postal_operaciones = \'\')',
        { replacements: { cp, nombre } },
      );
    }
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('cities', 'codigo_postal_operaciones');
  },
};
