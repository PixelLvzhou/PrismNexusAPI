const https = require('https');

const weatherIcons = {
  'sunny': '☀️',
  'clear': '☀️',
  'cloudy': '☁️',
  'overcast': '🌥️',
  'fog': '🌫️',
  'drizzle': '🌦️',
  'rain': '🌧️',
  'snow': '❄️',
  'thunderstorm': '⛈️',
  'hail': '🧊'
};

const amapConditionMap = {
  '晴': { condition: '晴朗', icon: 'sunny' },
  '多云': { condition: '多云', icon: 'cloudy' },
  '阴': { condition: '阴天', icon: 'overcast' },
  '小雨': { condition: '小雨', icon: 'rain' },
  '中雨': { condition: '中雨', icon: 'rain' },
  '大雨': { condition: '大雨', icon: 'rain' },
  '暴雨': { condition: '暴雨', icon: 'rain' },
  '小雪': { condition: '小雪', icon: 'snow' },
  '中雪': { condition: '中雪', icon: 'snow' },
  '大雪': { condition: '大雪', icon: 'snow' },
  '暴雪': { condition: '暴雪', icon: 'snow' },
  '雾': { condition: '雾', icon: 'fog' },
  '霾': { condition: '霾', icon: 'fog' },
  '雷阵雨': { condition: '雷阵雨', icon: 'thunderstorm' },
  '雷阵雨伴有冰雹': { condition: '雷阵雨伴冰雹', icon: 'thunderstorm' },
  '雨夹雪': { condition: '雨夹雪', icon: 'snow' },
  '毛毛雨': { condition: '毛毛雨', icon: 'drizzle' },
  '冻雨': { condition: '冻雨', icon: 'rain' },
  '沙尘': { condition: '沙尘', icon: 'fog' },
  '浮尘': { condition: '浮尘', icon: 'fog' },
  '扬沙': { condition: '扬沙', icon: 'fog' },
  '沙尘暴': { condition: '沙尘暴', icon: 'fog' }
};

const makeRequest = (url, timeout = 10000) => {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('请求超时')), timeout);
    
    https.get(url, (response) => {
      clearTimeout(timer);
      let data = '';
      response.on('data', (chunk) => data += chunk);
      response.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error('解析响应失败'));
        }
      });
    }).on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
};

const fetchAmapGeocode = async (cityName) => {
  const amapKey = process.env.AMAP_KEY;
  const url = `https://restapi.amap.com/v3/geocode/geo?address=${encodeURIComponent(cityName)}&key=${amapKey}`;
  const result = await makeRequest(url);
  
  if (result.status === '1' && result.geocodes && result.geocodes.length > 0) {
    const geocode = result.geocodes[0];
    return {
      cityCode: geocode.adcode,
      province: geocode.province,
      city: geocode.city,
      district: geocode.district,
      formattedAddress: geocode.formatted_address
    };
  }
  throw new Error('地理编码失败: ' + (result.info || '未知错误'));
};

const fetchAmapReverseGeocode = async (latitude, longitude) => {
  const amapKey = process.env.AMAP_KEY;
  const url = `https://restapi.amap.com/v3/geocode/regeo?location=${longitude},${latitude}&key=${amapKey}`;
  const result = await makeRequest(url);
  
  if (result.status === '1' && result.regeocode) {
    const addressComponent = result.regeocode.addressComponent;
    return {
      cityCode: addressComponent.adcode,
      province: addressComponent.province,
      city: addressComponent.city,
      district: addressComponent.district,
      formattedAddress: result.regeocode.formatted_address
    };
  }
  throw new Error('逆地理编码失败: ' + (result.info || '未知错误'));
};

const fetchAmapLiveWeather = async (cityCode) => {
  const amapKey = process.env.AMAP_KEY;
  const url = `https://restapi.amap.com/v3/weather/weatherInfo?city=${cityCode}&key=${amapKey}&extensions=base`;
  const result = await makeRequest(url);
  
  if (result.status === '1' && result.lives && result.lives.length > 0) {
    return result.lives[0];
  }
  throw new Error('获取实时天气失败: ' + (result.info || '未知错误'));
};

const fetchAmapForecastWeather = async (cityCode) => {
  const amapKey = process.env.AMAP_KEY;
  const url = `https://restapi.amap.com/v3/weather/weatherInfo?city=${cityCode}&key=${amapKey}&extensions=all`;
  const result = await makeRequest(url);
  
  if (result.status === '1' && result.forecasts && result.forecasts.length > 0) {
    return result.forecasts[0];
  }
  throw new Error('获取天气预报失败: ' + (result.info || '未知错误'));
};

const getLocationInfo = async (req) => {
  const { lat, lon, city } = req.query;
  
  if (lat && lon && !isNaN(parseFloat(lat)) && !isNaN(parseFloat(lon))) {
    return await fetchAmapReverseGeocode(parseFloat(lat), parseFloat(lon));
  }
  
  if (city) {
    const geocode = await fetchAmapGeocode(city);
    return {
      cityCode: geocode.cityCode,
      province: geocode.province || '',
      city: geocode.city || '',
      district: geocode.district || '',
      formattedAddress: geocode.formattedAddress
    };
  }
  
  return {
    cityCode: '110100',
    province: '北京市',
    city: '北京市',
    district: '东城区',
    formattedAddress: '北京市东城区'
  };
};

const buildWeatherResponse = (locationInfo, liveData, forecastData) => {
  const conditionInfo = amapConditionMap[liveData.weather] || { 
    condition: liveData.weather, 
    icon: 'cloudy' 
  };
  
  const todayForecast = forecastData && forecastData.casts && forecastData.casts.length > 0 
    ? forecastData.casts[0] 
    : null;
  
  return {
    location: {
      cityCode: locationInfo.cityCode,
      province: locationInfo.province,
      city: locationInfo.city,
      district: locationInfo.district,
      fullAddress: locationInfo.formattedAddress
    },
    current: {
      temperature: parseInt(liveData.temperature),
      weather: conditionInfo.condition,
      weatherRaw: liveData.weather,
      humidity: parseInt(liveData.humidity),
      windDirection: liveData.winddirection,
      windPower: liveData.windpower,
      windSpeed: windLevelToSpeed(liveData.windpower),
      icon: weatherIcons[conditionInfo.icon] || '🌡️'
    },
    forecast: {
      date: todayForecast ? todayForecast.date : '',
      weekday: todayForecast ? todayForecast.week : '',
      highTemperature: todayForecast ? parseInt(todayForecast.daytemp) : null,
      lowTemperature: todayForecast ? parseInt(todayForecast.nighttemp) : null,
      dayWeather: todayForecast ? todayForecast.dayweather : '',
      nightWeather: todayForecast ? todayForecast.nightweather : ''
    },
    updateTime: liveData.reporttime,
    source: '高德地图API'
  };
};

const windLevelToSpeed = (windPower) => {
  const levelMatch = windPower.match(/(\d+)/);
  if (!levelMatch) return 0;
  
  const level = parseInt(levelMatch[1]);
  const windSpeedMap = {
    0: 0.3, 1: 1.5, 2: 3.3, 3: 5.4, 4: 7.9, 5: 10.7, 6: 13.8,
    7: 17.1, 8: 20.7, 9: 24.4, 10: 28.4, 11: 32.5, 12: 36.9
  };
  
  return windSpeedMap[level] || 40;
};

const getDefaultWeatherData = () => {
  return {
    location: {
      cityCode: '110100',
      province: '北京市',
      city: '北京市',
      district: '东城区',
      fullAddress: '北京市东城区'
    },
    current: {
      temperature: 24,
      weather: '晴朗',
      weatherRaw: '晴',
      humidity: 50,
      windDirection: '东',
      windSpeed: 10,
      icon: '☀️'
    },
    forecast: {
      date: '',
      weekday: '',
      highTemperature: 30,
      lowTemperature: 20,
      dayWeather: '晴',
      nightWeather: '晴'
    },
    updateTime: new Date().toLocaleString('zh-CN'),
    source: '默认数据'
  };
};

const isPrivateIp = (ip) => {
  if (!ip) return true;
  const normalized = ip.replace(/^::ffff:/, '');
  return normalized === '::1' ||
    normalized === '127.0.0.1' ||
    normalized.startsWith('10.') ||
    normalized.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(normalized);
};

const getClientIp = (req) => {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return forwarded.split(',')[0].trim();
  return req.socket.remoteAddress;
};

const fetchAmapIpLocation = async (req) => {
  const amapKey = process.env.AMAP_KEY;
  const clientIp = getClientIp(req);
  const ipParam = isPrivateIp(clientIp) ? '' : `&ip=${encodeURIComponent(clientIp)}`;
  const url = `https://restapi.amap.com/v3/ip?key=${amapKey}${ipParam}`;
  const result = await makeRequest(url);

  if (result.status === '1') {
    const province = Array.isArray(result.province) ? '' : (result.province || '');
    const city = Array.isArray(result.city) ? '' : (result.city || '');
    return {
      province,
      city: city || province,
      adcode: Array.isArray(result.adcode) ? '' : (result.adcode || '')
    };
  }

  throw new Error('IP定位失败: ' + (result.info || '未知错误'));
};

const getWeather = async (req, res) => {
  try {
    const amapKey = process.env.AMAP_KEY;
    const hasValidKey = amapKey && amapKey !== 'your_amap_key_here';
    
    if (!hasValidKey) {
      console.warn('未配置高德地图API密钥');
      return res.json(getDefaultWeatherData());
    }
    
    const locationInfo = await getLocationInfo(req);
    console.log('定位结果:', JSON.stringify(locationInfo));
    
    const [liveData, forecastData] = await Promise.all([
      fetchAmapLiveWeather(locationInfo.cityCode),
      fetchAmapForecastWeather(locationInfo.cityCode).catch(() => null)
    ]);
    
    const result = buildWeatherResponse(locationInfo, liveData, forecastData);
    console.log('天气数据:', JSON.stringify(result));
    
    res.json(result);
  } catch (error) {
    console.error('获取天气失败:', error.message);
    res.json(getDefaultWeatherData());
  }
};

const getWeatherForecast = async (req, res) => {
  try {
    const amapKey = process.env.AMAP_KEY;
    const hasValidKey = amapKey && amapKey !== 'your_amap_key_here';
    
    if (!hasValidKey) {
      console.warn('未配置高德地图API密钥');
      return res.json([]);
    }
    
    const locationInfo = await getLocationInfo(req);
    const forecastData = await fetchAmapForecastWeather(locationInfo.cityCode);
    
    const casts = forecastData.casts || [];
    const result = casts.map(cast => ({
      date: cast.date,
      weekday: cast.week,
      dayWeather: cast.dayweather,
      nightWeather: cast.nightweather,
      highTemperature: parseInt(cast.daytemp),
      lowTemperature: parseInt(cast.nighttemp),
      dayWind: cast.daywind,
      nightWind: cast.nightwind,
      dayPower: cast.daypower,
      nightPower: cast.nightpower
    }));
    
    res.json(result);
  } catch (error) {
    console.error('获取天气预报失败:', error.message);
    res.json([]);
  }
};

const getIpLocation = async (req, res) => {
  try {
    const ipLocation = await fetchAmapIpLocation(req);
    res.json(ipLocation);
  } catch (error) {
    console.error('获取IP定位失败:', error.message);
    res.json({ province: '', city: '', adcode: '' });
  }
};

module.exports = { getWeather, getWeatherForecast, getIpLocation };