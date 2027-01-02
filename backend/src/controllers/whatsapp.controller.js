const settingService = require('../services/setting.service');
const whatsappService = require('../services/whatsapp.service');
const { asyncHandler } = require('../utils/asyncHandler');
const { ApiResponse } = require('../utils/ApiResponse');
const { ApiError } = require('../utils/ApiError');

const status = asyncHandler(async (_req, res) => {
  const settings = await settingService.getAdmin();
  let notifier = null;
  let notifierError = null;
  try {
    notifier = await whatsappService.getStatus();
  } catch (error) {
    notifierError = error.message;
  }
  return ApiResponse.success(
    res,
    {
      settings: {
        whatsappAlertsEnabled: Boolean(settings.whatsappAlertsEnabled),
        whatsappSenderNumber: settings.whatsappSenderNumber || '',
        whatsappAlertNumbers: whatsappService.parseAlertNumbers(settings.whatsappAlertNumbers),
        whatsappGroupName: settings.whatsappGroupName || 'SCOSHA Orders',
      },
      notifier,
      notifierError,
    },
    'WhatsApp status fetched'
  );
});

const pair = asyncHandler(async (req, res) => {
  const settings = await settingService.getAdmin();
  const phone = req.body.phone || settings.whatsappSenderNumber;
  if (!phone) {
    throw ApiError.badRequest('Save the spare sender number first');
  }
  const result = await whatsappService.pair(phone);
  return ApiResponse.success(res, result, 'Pairing code requested');
});

const unlink = asyncHandler(async (_req, res) => {
  const result = await whatsappService.unlink();
  return ApiResponse.success(res, result, 'WhatsApp phone unlinked');
});

const setupGroup = asyncHandler(async (req, res) => {
  const settings = await settingService.getAdmin();
  const groupName = req.body.groupName || settings.whatsappGroupName || 'SCOSHA Orders';
  const participants =
    req.body.participants || whatsappService.parseAlertNumbers(settings.whatsappAlertNumbers);
  const result = await whatsappService.setupGroup({ groupName, participants });
  return ApiResponse.success(res, result, 'WhatsApp group ready');
});

const testMessage = asyncHandler(async (_req, res) => {
  const settings = await settingService.getAdmin();
  const result = await whatsappService.sendTest(settings);
  return ApiResponse.success(res, result, 'Test message sent');
});

module.exports = {
  status,
  pair,
  unlink,
  setupGroup,
  testMessage,
};
