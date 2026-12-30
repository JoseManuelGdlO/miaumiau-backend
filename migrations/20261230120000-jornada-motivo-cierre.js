'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('jornadas_repartidor', 'motivo_cierre', {
      type: Sequelize.STRING(30),
      allowNull: true,
    });
    await queryInterface.addColumn('jornadas_repartidor', 'nota_cierre', {
      type: Sequelize.STRING(500),
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('jornadas_repartidor', 'nota_cierre');
    await queryInterface.removeColumn('jornadas_repartidor', 'motivo_cierre');
  },
};
