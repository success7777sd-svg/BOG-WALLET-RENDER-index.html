import 'react-native-get-random-values';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  SafeAreaView,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Image,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Alert,
  Share,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Wallet, JsonRpcProvider, parseEther, formatEther } from 'ethers';

let ImagePickerModule = null;
try {
  ImagePickerModule = require('expo-image-picker');
} catch {
  ImagePickerModule = null;
}

let ClipboardModule = null;
try {
  ClipboardModule = require('expo-clipboard');
} catch {
  ClipboardModule = null;
}

const TOP_UP_AMOUNT_BOG = '100';
const TOP_UP_VALUE_HEX = `0x${parseEther(TOP_UP_AMOUNT_BOG).toString(16)}`;

const DEFAULT_NETWORK_CONFIG = {
  networkName: 'Denis Sitarz',
  symbol: 'BÓG',
  rpcUrl: 'https://ethereum-638g.onrender.com',
  chainId: 1337,
  faucetFrom: '0x71562b71999873db5b286df957af199ec94617f7',
  topUpValueHex: TOP_UP_VALUE_HEX,
};

const PRICE_API_URL =
  'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=pln';

const STORAGE_KEYS = {
  address: '@bog_wallet_active_address',
  mnemonic: '@bog_wallet_mnemonic_v1',
  privateKey: '@bog_wallet_private_key_v1',
  tokens: '@bog_wallet_custom_tokens_v1',
  txs: '@bog_wallet_tx_history_v1',
  settings: '@bog_wallet_network_settings_v1',
};

const COLORS = {
  bg: '#050505',
  card: '#0E0E0E',
  cardAlt: '#151515',
  yellow: '#FFE600',
  yellowSoft: 'rgba(255, 230, 0, 0.16)',
  ledWhite: '#FFFFFF',
  ledGlow: 'rgba(255, 255, 255, 0.35)',
  textMuted: '#B8B28A',
  border: '#FFE600',
};

function normalizeAddress(addr) {
  const trimmed = (addr || '').trim();
  if (!trimmed) return '';
  return trimmed.startsWith('0x') || trimmed.startsWith('0X')
    ? `0x${trimmed.slice(2)}`
    : `0x${trimmed}`;
}

function isValidAddress(addr) {
  return /^0x[a-fA-F0-9]{40}$/.test(normalizeAddress(addr));
}

function parsePositiveNumber(raw) {
  const normalized = String(raw || '').replace(',', '.').trim();
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function formatPln(value) {
  if (typeof value !== 'number' || Number.isNaN(value)) return '—';
  return `${value.toLocaleString('pl-PL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} PLN`;
}

async function copySecretValue(label, value) {
  if (!value) {
    Alert.alert('Brak danych', `Nie zapisano wartości: ${label}.`);
    return;
  }
  try {
    if (ClipboardModule?.setStringAsync) {
      await ClipboardModule.setStringAsync(value);
      Alert.alert('Skopiowano', `Skopiowano ${label} do schowka.`);
      return;
    }
  } catch {}
  await Share.share({ message: value, title: label });
}

async function rpcCall(rpcUrl, method, params = []) {
  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params,
    }),
  });
  const json = await response.json();
  if (json.error) {
    throw new Error(json.error.message || 'Błąd RPC');
  }
  return json.result;
}

async function fetchBtcPricePln() {
  const response = await fetch(PRICE_API_URL);
  const data = await response.json();
  const pln = data?.bitcoin?.pln;
  if (typeof pln !== 'number') {
    throw new Error('Brak kursu PLN');
  }
  return pln;
}

export default function App() {
  const [settings, setSettings] = useState(DEFAULT_NETWORK_CONFIG);
  const [draftSettings, setDraftSettings] = useState(DEFAULT_NETWORK_CONFIG);
  const [screen, setScreen] = useState('main');

  const [activeTab, setActiveTab] = useState('wallet');
  const [activeAddress, setActiveAddress] = useState('');
  const [savedMnemonic, setSavedMnemonic] = useState('');
  const [savedPrivateKey, setSavedPrivateKey] = useState('');

  const [balanceBog, setBalanceBog] = useState('0.00');
  const [pricePln, setPricePln] = useState(null);
  const [tokens, setTokens] = useState([]);
  const [txHistory, setTxHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [booting, setBooting] = useState(true);

  const [tokenName, setTokenName] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState('');
  const [tokenPrice, setTokenPrice] = useState('1.00');
  const [tokenSupply, setTokenSupply] = useState('1000');
  const [tokenLogoUri, setTokenLogoUri] = useState('');

  const [recoverModalVisible, setRecoverModalVisible] = useState(false);
  const [recoverInput, setRecoverInput] = useState('');
  const [recoverType, setRecoverType] = useState('mnemonic');

  const [receiveModalVisible, setReceiveModalVisible] = useState(false);
  const [sendModalVisible, setSendModalVisible] = useState(false);
  const [sendAssetId, setSendAssetId] = useState('NATIVE');
  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('');

  const appendTx = useCallback(async (entry) => {
    setTxHistory((prev) => {
      const next = [entry, ...prev].slice(0, 50);
      AsyncStorage.setItem(STORAGE_KEYS.txs, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [mnem, pk, savedTokens, savedTxs, savedSettings] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.mnemonic),
          AsyncStorage.getItem(STORAGE_KEYS.privateKey),
          AsyncStorage.getItem(STORAGE_KEYS.tokens),
          AsyncStorage.getItem(STORAGE_KEYS.txs),
          AsyncStorage.getItem(STORAGE_KEYS.settings),
        ]);
        if (mnem) setSavedMnemonic(mnem);
        if (pk) setSavedPrivateKey(pk);
        if (savedTokens) setTokens(JSON.parse(savedTokens));
        if (savedTxs) setTxHistory(JSON.parse(savedTxs));
        if (savedSettings) {
          const parsed = { ...DEFAULT_NETWORK_CONFIG, ...JSON.parse(savedSettings) };
          setSettings(parsed);
          setDraftSettings(parsed);
        }
      } catch {
      } finally {
        setActiveAddress('');
        setBooting(false);
      }
    })();
  }, []);

  const refreshPrice = useCallback(async () => {
    try {
      const pln = await fetchBtcPricePln();
      setPricePln(pln);
    } catch {}
  }, []);

  const refreshBalance = useCallback(
    async (addr) => {
      const cleanAddr = normalizeAddress(addr);
      if (!cleanAddr || !isValidAddress(cleanAddr)) return;
      try {
        const hexBal = await rpcCall(settings.rpcUrl, 'eth_getBalance', [cleanAddr, 'latest']);
        const wei = BigInt(hexBal || '0x0');
        const formatted = Number(formatEther(wei));
        setBalanceBog(
          Number.isFinite(formatted)
            ? formatted.toLocaleString('pl-PL', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 4,
              })
            : '0.00'
        );
      } catch {}
    },
    [settings.rpcUrl]
  );

  useEffect(() => {
    refreshPrice();
    if (activeAddress) refreshBalance(activeAddress);
  }, [activeAddress, refreshPrice, refreshBalance]);

  const handleSaveSettings = async () => {
    const cleanRpc = (draftSettings.rpcUrl || '').trim();
    const parsedChainId = Number(String(draftSettings.chainId || '').trim());
    const cleanFaucet = normalizeAddress(draftSettings.faucetFrom);
    const cleanTopUpHex = (draftSettings.topUpValueHex || '').trim();

    if (!cleanRpc.startsWith('http')) {
      Alert.alert('Błąd', 'Podaj poprawny adres RPC (http/https).');
      return;
    }
    if (!Number.isInteger(parsedChainId) || parsedChainId <= 0) {
      Alert.alert('Błąd', 'Chain ID musi być dodatnią liczbą całkowitą.');
      return;
    }
    if (cleanFaucet && !isValidAddress(cleanFaucet)) {
      Alert.alert('Błąd', 'Adres faucetu musi być poprawnym adresem 0x.');
      return;
    }

    const nextSettings = {
      networkName:
        (draftSettings.networkName || '').trim() || DEFAULT_NETWORK_CONFIG.networkName,
      symbol:
        (draftSettings.symbol || '').trim().toUpperCase() || DEFAULT_NETWORK_CONFIG.symbol,
      rpcUrl: cleanRpc,
      chainId: parsedChainId,
      faucetFrom: cleanFaucet || DEFAULT_NETWORK_CONFIG.faucetFrom,
      topUpValueHex: cleanTopUpHex || TOP_UP_VALUE_HEX,
    };

    setSettings(nextSettings);
    setDraftSettings(nextSettings);
    await AsyncStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(nextSettings));
    setScreen('main');
    if (activeAddress) refreshBalance(activeAddress);
    Alert.alert('Zapisano', 'Parametry sieci zostały zaktualizowane.');
  };

  const handleResetSettings = async () => {
    setSettings(DEFAULT_NETWORK_CONFIG);
    setDraftSettings(DEFAULT_NETWORK_CONFIG);
    await AsyncStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(DEFAULT_NETWORK_CONFIG));
    Alert.alert('Przywrócono', 'Ustawiono domyślne parametry sieci.');
  };

  const handleCreateWallet = async () => {
    try {
      const newWallet = Wallet.createRandom();
      const nextAddr = newWallet.address;
      const phrase = newWallet.mnemonic?.phrase || '';
      const pk = newWallet.privateKey || '';

      await Promise.all([
        AsyncStorage.setItem(STORAGE_KEYS.address, nextAddr),
        AsyncStorage.setItem(STORAGE_KEYS.mnemonic, phrase),
        AsyncStorage.setItem(STORAGE_KEYS.privateKey, pk),
      ]);

      setActiveAddress(nextAddr);
      setSavedMnemonic(phrase);
      setSavedPrivateKey(pk);
      setScreen('main');
      setActiveTab('wallet');

      await appendTx({
        id: `${Date.now()}`,
        type: 'CREATE_WALLET',
        summary: `Nowy portfel EVM: ${nextAddr}`,
      });

      Alert.alert(
        'Utworzono portfel',
        `Adres: ${nextAddr}\n\nMnemonik i klucz prywatny zapisano w sekcji Recovery.`
      );
    } catch {
      Alert.alert('Błąd', 'Nie udało się utworzyć portfela.');
    }
  };

  const handleRecoverWallet = async () => {
    const trimmed = recoverInput.trim();
    if (!trimmed) {
      Alert.alert('Błąd', 'Pole nie może być puste.');
      return;
    }
    try {
      const isMnemonic = recoverType === 'mnemonic';
      const normalizedPk = normalizeAddress(trimmed);
      const recoveredWallet = isMnemonic
        ? Wallet.fromPhrase(trimmed)
        : new Wallet(normalizedPk);

      const nextAddr = recoveredWallet.address;
      const phrase = isMnemonic ? trimmed : recoveredWallet.mnemonic?.phrase || '';
      const pk = recoveredWallet.privateKey || '';

      await Promise.all([
        AsyncStorage.setItem(STORAGE_KEYS.address, nextAddr),
        AsyncStorage.setItem(STORAGE_KEYS.mnemonic, phrase),
        AsyncStorage.setItem(STORAGE_KEYS.privateKey, pk),
      ]);

      setActiveAddress(nextAddr);
      setSavedMnemonic(phrase);
      setSavedPrivateKey(pk);
      setRecoverInput('');
      setRecoverModalVisible(false);
      setScreen('main');
      await refreshBalance(nextAddr);
      await appendTx({
        id: `${Date.now()}`,
        type: 'RECOVER_WALLET',
        summary: `Odzyskano portfel: ${nextAddr}`,
      });
      Alert.alert('Sukces', `Odzyskano adres: ${nextAddr}`);
    } catch (err) {
      Alert.alert('Błąd', `Nieprawidłowe dane odzyskiwania: ${err.message}`);
    }
  };

  const handleTopUp = async () => {
    const targetAddress = normalizeAddress(activeAddress);
    if (!isValidAddress(targetAddress)) {
      Alert.alert('Brak adresu', 'Najpierw utwórz lub przywróć portfel.');
      return;
    }
    setLoading(true);
    try {
      const hash = await rpcCall(settings.rpcUrl, 'eth_sendTransaction', [
        {
          from: settings.faucetFrom,
          to: targetAddress,
          value: TOP_UP_VALUE_HEX,
        },
      ]);
      await appendTx({
        id: `${Date.now()}`,
        type: 'TOP_UP',
        summary: `Doładowano ${TOP_UP_AMOUNT_BOG} ${settings.symbol} → ${targetAddress} (${hash || 'ok'})`,
      });
      await refreshBalance(targetAddress);
      Alert.alert(
        'Doładowano',
        `Wysłano ${TOP_UP_AMOUNT_BOG} ${settings.symbol} na ${targetAddress}`
      );
    } catch (err) {
      Alert.alert('RPC', err.message || 'Nie udało się doładować portfela.');
    } finally {
      setLoading(false);
    }
  };

  const handlePickLogo = async () => {
    if (!ImagePickerModule?.launchImageLibraryAsync) {
      Alert.alert('Logo', 'Moduł galerii nie jest dostępny.');
      return;
    }
    const perm = await ImagePickerModule.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Uprawnienia', 'Zezwól na dostęp do galerii.');
      return;
    }
    const res = await ImagePickerModule.launchImageLibraryAsync({
      mediaTypes: ImagePickerModule.MediaTypeOptions?.Images ?? ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });
    if (!res.canceled && res.assets?.[0]?.uri) {
      setTokenLogoUri(res.assets[0].uri);
    }
  };

  const handleCreateToken = async () => {
    const cleanName = tokenName.trim();
    const cleanSymbol = tokenSymbol.trim().toUpperCase();
    const price = parsePositiveNumber(tokenPrice);
    const supply = parsePositiveNumber(tokenSupply) ?? 1000;
    if (!cleanName || !cleanSymbol || !price) {
      Alert.alert('Błąd', 'Podaj nazwę, symbol oraz poprawną cenę (> 0).');
      return;
    }
    const newToken = {
      id: `TKN_${Date.now()}`,
      name: cleanName,
      symbol: cleanSymbol,
      pricePln: price,
      balance: supply,
      logoUri: tokenLogoUri.trim(),
      owner: activeAddress || 'LOCAL',
    };
    const nextTokens = [newToken, ...tokens];
    setTokens(nextTokens);
    await AsyncStorage.setItem(STORAGE_KEYS.tokens, JSON.stringify(nextTokens));
    await appendTx({
      id: `${Date.now()}`,
      type: 'CREATE_TOKEN',
      summary: `Utworzono ${supply} ${cleanSymbol} (${formatPln(price)})`,
    });
    setTokenName('');
    setTokenSymbol('');
    setTokenPrice('1.00');
    setTokenSupply('1000');
    setTokenLogoUri('');
    setActiveTab('tokens');
  };

  const handleShareAddress = async () => {
    if (!activeAddress) return;
    await Share.share({
      message: `Sieć ${settings.networkName} (${settings.symbol}) — adres odbioru: ${activeAddress}`,
    });
  };

  const openSendFor = (assetId = 'NATIVE') => {
    setSendAssetId(assetId);
    setSendTo('');
    setSendAmount('');
    setSendModalVisible(true);
  };

  const handleSendTransfer = async () => {
    const to = normalizeAddress(sendTo);
    const normalizedAmount = String(sendAmount || '').replace(',', '.').trim();
    const amount = parsePositiveNumber(normalizedAmount);

    if (!isValidAddress(to) || !amount) {
      Alert.alert('Błąd', 'Podaj poprawny adres odbiorcy (40 znaków hex) i kwotę > 0.');
      return;
    }

    if (sendAssetId === 'NATIVE') {
      const fromAddr = normalizeAddress(activeAddress);
      if (!isValidAddress(fromAddr)) {
        Alert.alert('Brak adresu', 'Najpierw utwórz lub przywróć portfel.');
        return;
      }
      setLoading(true);
      try {
        const wei = parseEther(normalizedAmount);
        let hash = '';

        const pk = normalizeAddress(savedPrivateKey);
        if (pk && /^0x[a-fA-F0-9]{64}$/.test(pk)) {
          const provider = new JsonRpcProvider(settings.rpcUrl, settings.chainId, {
            staticNetwork: true,
          });
          const signer = new Wallet(pk, provider);
          const txResponse = await signer.sendTransaction({
            to,
            value: wei,
          });
          hash = txResponse.hash;
        } else {
          hash = await rpcCall(settings.rpcUrl, 'eth_sendTransaction', [
            { from: fromAddr, to, value: `0x${wei.toString(16)}` },
          ]);
        }

        await appendTx({
          id: `${Date.now()}`,
          type: 'SEND_NATIVE',
          summary: `Wysłano ${normalizedAmount} ${settings.symbol} → ${to} (${hash || 'ok'})`,
        });
        await refreshBalance(fromAddr);
        setSendModalVisible(false);
        Alert.alert('Wysłano', `Wysłano ${normalizedAmount} ${settings.symbol} na ${to}`);
      } catch (err) {
        Alert.alert('Wysyłka', err?.shortMessage || err?.message || 'Błąd wysyłki w sieci RPC.');
      } finally {
        setLoading(false);
      }
      return;
    }

    const target = tokens.find((t) => t.id === sendAssetId);
    if (!target || target.balance < amount) {
      Alert.alert('Saldo', 'Za mało tokenów na koncie.');
      return;
    }
    const nextTokens = tokens.map((t) =>
      t.id === sendAssetId ? { ...t, balance: t.balance - amount } : t
    );
    setTokens(nextTokens);
    await AsyncStorage.setItem(STORAGE_KEYS.tokens, JSON.stringify(nextTokens));
    await appendTx({
      id: `${Date.now()}`,
      type: 'SEND_TOKEN',
      summary: `Wysłano ${amount} ${target.symbol} → ${to}`,
    });
    setSendModalVisible(false);
  };

  const portfolioValuePln = useMemo(() => {
    return tokens.reduce(
      (acc, t) => acc + Number(t.balance || 0) * Number(t.pricePln || 0),
      0
    );
  }, [tokens]);

  if (booting) {
    return (
      <SafeAreaView style={styles.container}>
        <ActivityIndicator color={COLORS.yellow} />
      </SafeAreaView>
    );
  }

  if (screen === 'network') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.headerRow}>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => {
                setDraftSettings(settings);
                setScreen('main');
              }}
            >
              <Text style={styles.backBtnText}>← Wstecz</Text>
            </TouchableOpacity>
            <Text style={styles.title}>Ustawienia Sieci</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.muted}>Nazwa sieci / nagłówek</Text>
            <TextInput
              style={styles.input}
              value={draftSettings.networkName}
              onChangeText={(v) => setDraftSettings((s) => ({ ...s, networkName: v }))}
              placeholder="Denis Sitarz"
              placeholderTextColor={COLORS.textMuted}
            />

            <Text style={styles.muted}>Symbol waluty natywnej</Text>
            <TextInput
              style={styles.input}
              value={draftSettings.symbol}
              onChangeText={(v) => setDraftSettings((s) => ({ ...s, symbol: v }))}
              placeholder="BÓG"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="characters"
            />

            <Text style={styles.muted}>RPC URL</Text>
            <TextInput
              style={styles.input}
              value={draftSettings.rpcUrl}
              onChangeText={(v) => setDraftSettings((s) => ({ ...s, rpcUrl: v }))}
              placeholder="https://..."
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
            />

            <Text style={styles.muted}>Chain ID</Text>
            <TextInput
              style={styles.input}
              value={String(draftSettings.chainId)}
              onChangeText={(v) => setDraftSettings((s) => ({ ...s, chainId: v }))}
              placeholder="1337"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="numeric"
            />

            <Text style={styles.muted}>Adres faucetu (doładowanie)</Text>
            <TextInput
              style={styles.input}
              value={draftSettings.faucetFrom}
              onChangeText={(v) => setDraftSettings((s) => ({ ...s, faucetFrom: v }))}
              placeholder="0x..."
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
            />

            <Text style={styles.muted}>Kwota doładowania (HEX wei — stałe 100 BÓG)</Text>
            <TextInput
              style={styles.input}
              value={TOP_UP_VALUE_HEX}
              editable={false}
              placeholderTextColor={COLORS.textMuted}
            />

            <View style={styles.row}>
              <TouchableOpacity style={styles.btn} onPress={handleResetSettings}>
                <Text style={styles.btnText}>Domyślne</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={handleSaveSettings}>
                <Text style={styles.btnText}>Zapisz</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (screen === 'recovery') {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.headerRow}>
            <TouchableOpacity style={styles.backBtn} onPress={() => setScreen('main')}>
              <Text style={styles.backBtnText}>← Wstecz</Text>
            </TouchableOpacity>
            <Text style={styles.title}>Ustawienia Recovery</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Kopia zapasowa aktywnego portfela</Text>
            <Text style={styles.muted}>Adres aktywny</Text>
            <Text style={styles.mono}>{activeAddress || 'Brak portfela'}</Text>

            <Text style={styles.muted}>Private Key</Text>
            <Text style={styles.mono}>{savedPrivateKey || 'Brak zapisanego klucza'}</Text>
            <TouchableOpacity
              style={styles.btn}
              onPress={() => copySecretValue('Private Key', savedPrivateKey)}
            >
              <Text style={styles.btnText}>Kopiuj Private Key</Text>
            </TouchableOpacity>

            <Text style={styles.muted}>Mnemonic (fraza seed)</Text>
            <Text style={styles.mono}>{savedMnemonic || 'Brak zapisanego mnemonika'}</Text>
            <TouchableOpacity
              style={styles.btn}
              onPress={() => copySecretValue('Mnemonic', savedMnemonic)}
            >
              <Text style={styles.btnText}>Kopiuj Mnemonic</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Przywróć / importuj portfel</Text>
            <View style={styles.row}>
              <TouchableOpacity
                style={[
                  styles.btn,
                  recoverType === 'mnemonic' && { borderColor: '#FFFFFF', borderWidth: 2 },
                ]}
                onPress={() => setRecoverType('mnemonic')}
              >
                <Text style={styles.btnText}>Mnemonik</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.btn,
                  recoverType === 'privateKey' && { borderColor: '#FFFFFF', borderWidth: 2 },
                ]}
                onPress={() => setRecoverType('privateKey')}
              >
                <Text style={styles.btnText}>Klucz prywatny</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.input}
              value={recoverInput}
              onChangeText={setRecoverInput}
              placeholder={
                recoverType === 'mnemonic' ? 'Wpisz frazę seed...' : 'Wpisz klucz prywatny 0x...'
              }
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
              multiline={recoverType === 'mnemonic'}
            />
            <TouchableOpacity style={styles.btn} onPress={handleRecoverWallet}>
              <Text style={styles.btnText}>Zapisz i przywróć</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (!activeAddress) {
    return (
      <SafeAreaView style={[styles.container, styles.welcomeContainer]}>
        <View style={styles.welcomeTopBar}>
          <TouchableOpacity
            style={styles.gearBtn}
            onPress={() => {
              setDraftSettings(settings);
              setScreen('network');
            }}
          >
            <Text style={styles.btnText}>⚙ Sieć</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.welcomeContent}>
          <Text style={styles.welcomeTitle}>{settings.networkName}</Text>
          <Text style={styles.welcomeBrand}>BÓG WALLET</Text>
          <Text style={styles.welcomeSubtitle}>Piesek Kojotek</Text>

          <View style={styles.welcomeButtons}>
            <TouchableOpacity style={styles.welcomeBtn} onPress={handleCreateWallet}>
              <Text style={styles.welcomeBtnText}>NOWY PORTFEL</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.welcomeBtn}
              onPress={() => {
                setRecoverType('mnemonic');
                setRecoverModalVisible(true);
              }}
            >
              <Text style={styles.welcomeBtnText}>ODZYSKAJ PORTFEL</Text>
            </TouchableOpacity>
          </View>
        </View>

        <Modal visible={recoverModalVisible} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Odzyskaj portfel EVM</Text>
              <View style={styles.row}>
                <TouchableOpacity
                  style={[
                    styles.btn,
                    recoverType === 'mnemonic' && { borderColor: '#FFFFFF', borderWidth: 2 },
                  ]}
                  onPress={() => setRecoverType('mnemonic')}
                >
                  <Text style={styles.btnText}>Mnemonik</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.btn,
                    recoverType === 'privateKey' && { borderColor: '#FFFFFF', borderWidth: 2 },
                  ]}
                  onPress={() => setRecoverType('privateKey')}
                >
                  <Text style={styles.btnText}>Klucz prywatny</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.input}
                value={recoverInput}
                onChangeText={setRecoverInput}
                placeholder={
                  recoverType === 'mnemonic' ? 'Wpisz frazę seed...' : 'Wpisz klucz prywatny 0x...'
                }
                placeholderTextColor={COLORS.textMuted}
                autoCapitalize="none"
                multiline={recoverType === 'mnemonic'}
              />
              <View style={styles.row}>
                <TouchableOpacity style={styles.btn} onPress={() => setRecoverModalVisible(false)}>
                  <Text style={styles.btnText}>Anuluj</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.btn} onPress={handleRecoverWallet}>
                  <Text style={styles.btnText}>Zapisz</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <View style={styles.flex1}>
            <Text style={styles.title}>{settings.networkName}</Text>
            <Text style={styles.muted}>
              RPC: {settings.rpcUrl} · Chain ID: {settings.chainId}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.gearBtn}
              onPress={() => {
                setDraftSettings(settings);
                setScreen('network');
              }}
            >
              <Text style={styles.btnText}>⚙ Sieć</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.gearBtn} onPress={() => setScreen('recovery')}>
              <Text style={styles.btnText}>🔑 Recovery</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.tabs}>
          {[
            ['wallet', 'Portfel'],
            ['tokens', `Tokeny (${tokens.length})`],
            ['create', '+ Token'],
            ['tx', 'Historia'],
          ].map(([key, label]) => (
            <TouchableOpacity
              key={key}
              style={[styles.tab, activeTab === key && styles.tabActive]}
              onPress={() => setActiveTab(key)}
            >
              <Text style={[styles.tabText, activeTab === key && styles.tabTextActive]}>
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {activeTab === 'wallet' && (
          <>
            <View style={styles.card}>
              <Text style={styles.muted}>Adres aktywny</Text>
              <Text style={styles.mono}>{activeAddress}</Text>
              <Text style={styles.balance}>
                {balanceBog} {settings.symbol}
              </Text>
              <Text style={styles.muted}>
                Wartość tokenów: {formatPln(portfolioValuePln)} · BTC ref: {formatPln(pricePln)}
              </Text>
            </View>

            <View style={styles.row}>
              <TouchableOpacity style={styles.btn} onPress={() => setActiveAddress('')}>
                <Text style={styles.btnText}>Wyloguj / Zmień</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={handleTopUp} disabled={loading}>
                <Text style={styles.btnText}>
                  {loading ? '...' : `Doładuj ${TOP_UP_AMOUNT_BOG} ${settings.symbol}`}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.row}>
              <TouchableOpacity style={styles.btn} onPress={() => setReceiveModalVisible(true)}>
                <Text style={styles.btnText}>Odbierz</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={() => openSendFor('NATIVE')}>
                <Text style={styles.btnText}>Wyślij {settings.symbol}</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.ledBanner}>
              <View style={styles.ledHaloOuter} />
              <View style={styles.ledHaloInner} />
              <Text style={styles.ledLineTop}>Denis Sitarz</Text>
              <Text style={styles.ledLineCenter}>BÓG</Text>
              <Text style={styles.ledLineBottom}>Piesek Kojotek</Text>
            </View>
          </>
        )}

        {activeTab === 'tokens' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Twoje tokeny</Text>
            {tokens.length === 0 ? (
              <Text style={styles.muted}>Brak tokenów. Przejdź do „+ Token”.</Text>
            ) : (
              tokens.map((t) => (
                <View key={t.id} style={styles.tokenRow}>
                  {t.logoUri ? (
                    <Image source={{ uri: t.logoUri }} style={styles.logo} />
                  ) : (
                    <View style={styles.logoPlaceholder}>
                      <Text style={styles.btnText}>{t.symbol.slice(0, 2)}</Text>
                    </View>
                  )}
                  <View style={styles.flex1}>
                    <Text style={styles.tokenName}>
                      {t.name} ({t.symbol})
                    </Text>
                    <Text style={styles.muted}>
                      Saldo: {t.balance} · Cena: {formatPln(t.pricePln)}
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.smallBtn} onPress={() => openSendFor(t.id)}>
                    <Text style={styles.btnText}>Wyślij</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        )}

        {activeTab === 'create' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Utwórz własny token</Text>
            <TextInput
              style={styles.input}
              value={tokenName}
              onChangeText={setTokenName}
              placeholder="Nazwa tokena"
              placeholderTextColor={COLORS.textMuted}
            />
            <TextInput
              style={styles.input}
              value={tokenSymbol}
              onChangeText={setTokenSymbol}
              placeholder="Symbol"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="characters"
            />
            <TextInput
              style={styles.input}
              value={tokenPrice}
              onChangeText={setTokenPrice}
              placeholder="Cena w PLN"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="decimal-pad"
            />
            <TextInput
              style={styles.input}
              value={tokenSupply}
              onChangeText={setTokenSupply}
              placeholder="Podaż początkowa"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="numeric"
            />
            <TextInput
              style={styles.input}
              value={tokenLogoUri}
              onChangeText={setTokenLogoUri}
              placeholder="Link lub URI logo (opcjonalnie)"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
            />
            <View style={styles.row}>
              <TouchableOpacity style={styles.btn} onPress={handlePickLogo}>
                <Text style={styles.btnText}>Wybierz logo z galerii</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={handleCreateToken}>
                <Text style={styles.btnText}>Zapisz token</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {activeTab === 'tx' && (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Historia operacji</Text>
            {txHistory.length === 0 ? (
              <Text style={styles.muted}>Brak zapisanych operacji.</Text>
            ) : (
              txHistory.map((item) => (
                <View key={item.id} style={styles.txItem}>
                  <Text style={styles.mono}>
                    {item.type}: {item.summary}
                  </Text>
                </View>
              ))
            )}
          </View>
        )}
      </ScrollView>

      <Modal visible={receiveModalVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Odbiór środków i tokenów</Text>
            <Text style={styles.mono}>{activeAddress}</Text>
            <View style={styles.row}>
              <TouchableOpacity style={styles.btn} onPress={handleShareAddress}>
                <Text style={styles.btnText}>Udostępnij / Kopiuj</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={() => setReceiveModalVisible(false)}>
                <Text style={styles.btnText}>Zamknij</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={sendModalVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Wyślij {settings.symbol}</Text>
            <TextInput
              style={styles.input}
              value={sendTo}
              onChangeText={setSendTo}
              placeholder="Adres odbiorcy 0x..."
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
            />
            <TextInput
              style={styles.input}
              value={sendAmount}
              onChangeText={setSendAmount}
              placeholder={`Ilość ${settings.symbol} (np. 10)`}
              placeholderTextColor={COLORS.textMuted}
              keyboardType="decimal-pad"
            />
            <View style={styles.row}>
              <TouchableOpacity style={styles.btn} onPress={() => setSendModalVisible(false)}>
                <Text style={styles.btnText}>Anuluj</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={handleSendTransfer} disabled={loading}>
                <Text style={styles.btnText}>{loading ? '...' : `Wyślij ${settings.symbol}`}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { padding: 16, gap: 12, flexGrow: 1 },
  flex1: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerActions: { flexDirection: 'row', gap: 6 },
  backBtn: {
    backgroundColor: COLORS.yellowSoft,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  backBtnText: { color: COLORS.yellow, fontWeight: '700', fontSize: 13 },
  gearBtn: {
    backgroundColor: COLORS.yellowSoft,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  title: { color: COLORS.yellow, fontSize: 22, fontWeight: '700' },
  sectionTitle: { color: COLORS.yellow, fontSize: 16, fontWeight: '700' },
  tabs: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tab: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.card,
  },
  tabActive: { backgroundColor: COLORS.yellowSoft },
  tabText: { color: COLORS.textMuted, fontSize: 12, fontWeight: '600' },
  tabTextActive: { color: COLORS.yellow },
  card: {
    backgroundColor: COLORS.card,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 10,
  },
  balance: { color: COLORS.yellow, fontSize: 28, fontWeight: '700' },
  muted: { color: COLORS.textMuted, fontSize: 12 },
  mono: { color: '#FFFFFF', fontSize: 12 },
  row: { flexDirection: 'row', gap: 8 },
  btn: {
    flex: 1,
    backgroundColor: COLORS.yellowSoft,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  smallBtn: {
    backgroundColor: COLORS.yellowSoft,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  btnText: { color: COLORS.yellow, fontWeight: '700', fontSize: 12 },
  ledBanner: {
    flex: 1,
    minHeight: 240,
    marginTop: 8,
    borderRadius: 18,
    backgroundColor: '#070707',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
    paddingHorizontal: 16,
    overflow: 'hidden',
    position: 'relative',
  },
  ledHaloOuter: {
    position: 'absolute',
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  ledHaloInner: {
    position: 'absolute',
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  ledLineTop: {
    color: COLORS.ledWhite,
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: 1.5,
    textAlign: 'center',
    textShadowColor: COLORS.ledGlow,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 18,
  },
  ledLineCenter: {
    color: COLORS.ledWhite,
    fontSize: 54,
    fontWeight: '900',
    letterSpacing: 6,
    textAlign: 'center',
    marginVertical: 6,
    textShadowColor: COLORS.ledWhite,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 24,
  },
  ledLineBottom: {
    color: COLORS.ledWhite,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 1.2,
    textAlign: 'center',
    textShadowColor: COLORS.ledGlow,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 16,
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.cardAlt,
    padding: 10,
    borderRadius: 10,
  },
  logo: { width: 40, height: 40, borderRadius: 20 },
  logoPlaceholder: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.yellowSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenName: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  txItem: { backgroundColor: COLORS.cardAlt, padding: 10, borderRadius: 8 },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 16,
    backgroundColor: 'rgba(0,0,0,0.82)',
  },
  input: {
    color: '#FFFFFF',
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  welcomeContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  welcomeTopBar: {
    position: 'absolute',
    top: 16,
    right: 16,
  },
  welcomeContent: {
    alignItems: 'center',
    padding: 24,
    width: '100%',
  },
  welcomeTitle: {
    color: COLORS.yellow,
    fontSize: 28,
    fontWeight: '800',
    textAlign: 'center',
  },
  welcomeBrand: {
    color: COLORS.yellow,
    fontSize: 36,
    fontWeight: '900',
    textAlign: 'center',
    marginVertical: 4,
  },
  welcomeSubtitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 40,
  },
  welcomeButtons: {
    width: '100%',
    gap: 12,
  },
  welcomeBtn: {
    backgroundColor: 'transparent',
    borderColor: COLORS.yellow,
    borderWidth: 2,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  welcomeBtnText: {
    color: COLORS.yellow,
    fontWeight: '700',
    fontSize: 16,
  },
});
