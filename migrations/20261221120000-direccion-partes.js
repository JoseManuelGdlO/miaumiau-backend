'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('pedidos', 'direccion_partes', {
      type: Sequelize.JSON,
      allowNull: true,
    });
    await queryInterface.addColumn('clientes', 'direcciones_ocultas', {
      type: Sequelize.JSON,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('clientes', 'direcciones_ocultas');
    await queryInterface.removeColumn('pedidos', 'direccion_partes');
  },
};
