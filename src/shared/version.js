// 构建期单一版本号与测试探针开关真源（由 scripts/build.mjs 静态注入，源码零硬编码版本）

/* global __APP_VERSION__, __BH_TEST_PROBE__ */

export const APP_VERSION = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : 'dev';
export const IS_TEST_BUILD = typeof __BH_TEST_PROBE__ === 'boolean' && __BH_TEST_PROBE__ === true;
