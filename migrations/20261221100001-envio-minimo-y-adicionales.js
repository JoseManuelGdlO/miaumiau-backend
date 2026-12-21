'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('inventarios', 'envio_bajo_minimo', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true,
    });
    await queryInterface.addColumn('pedidos', 'envio', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: false,
      defaultValue: 0,
    });
    await queryInterface.addColumn('pedidos', 'adicionales', {
      type: Sequelize.JSON,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('pedidos', 'adicionales');
    await queryInterface.removeColumn('pedidos', 'envio');
    await queryInterface.removeColumn('inventarios', 'envio_bajo_minimo');
  },
};
