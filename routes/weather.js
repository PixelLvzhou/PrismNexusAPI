const express = require('express');
const router = express.Router();
const weatherController = require('../controllers/weatherController');

router.get('/weather', weatherController.getWeather);
router.get('/weather/forecast', weatherController.getWeatherForecast);
router.get('/weather/ip-location', weatherController.getIpLocation);

module.exports = router;
