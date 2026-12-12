import { PrismaClient } from '@prisma/client';

// name | state. Metros, state capitals and popular travel destinations.
const CITIES = `
Delhi|Delhi
New Delhi|Delhi
Mumbai|Maharashtra
Pune|Maharashtra
Nagpur|Maharashtra
Nashik|Maharashtra
Aurangabad|Maharashtra
Lonavala|Maharashtra
Mahabaleshwar|Maharashtra
Kolhapur|Maharashtra
Bengaluru|Karnataka
Mysuru|Karnataka
Mangaluru|Karnataka
Hubballi|Karnataka
Hampi|Karnataka
Gokarna|Karnataka
Coorg (Madikeri)|Karnataka
Chikmagalur|Karnataka
Chennai|Tamil Nadu
Coimbatore|Tamil Nadu
Madurai|Tamil Nadu
Tiruchirappalli|Tamil Nadu
Ooty|Tamil Nadu
Kodaikanal|Tamil Nadu
Rameswaram|Tamil Nadu
Kanyakumari|Tamil Nadu
Thanjavur|Tamil Nadu
Salem|Tamil Nadu
Hyderabad|Telangana
Warangal|Telangana
Visakhapatnam|Andhra Pradesh
Vijayawada|Andhra Pradesh
Tirupati|Andhra Pradesh
Guntur|Andhra Pradesh
Kolkata|West Bengal
Siliguri|West Bengal
Darjeeling|West Bengal
Kalimpong|West Bengal
Durgapur|West Bengal
Asansol|West Bengal
Ahmedabad|Gujarat
Surat|Gujarat
Vadodara|Gujarat
Rajkot|Gujarat
Bhuj|Gujarat
Dwarka|Gujarat
Somnath|Gujarat
Jaipur|Rajasthan
Jodhpur|Rajasthan
Udaipur|Rajasthan
Jaisalmer|Rajasthan
Bikaner|Rajasthan
Pushkar|Rajasthan
Ajmer|Rajasthan
Mount Abu|Rajasthan
Kota|Rajasthan
Chittorgarh|Rajasthan
Ranthambore|Rajasthan
Lucknow|Uttar Pradesh
Kanpur|Uttar Pradesh
Varanasi|Uttar Pradesh
Agra|Uttar Pradesh
Prayagraj|Uttar Pradesh
Mathura|Uttar Pradesh
Vrindavan|Uttar Pradesh
Ayodhya|Uttar Pradesh
Noida|Uttar Pradesh
Ghaziabad|Uttar Pradesh
Meerut|Uttar Pradesh
Gorakhpur|Uttar Pradesh
Bhopal|Madhya Pradesh
Indore|Madhya Pradesh
Gwalior|Madhya Pradesh
Jabalpur|Madhya Pradesh
Ujjain|Madhya Pradesh
Khajuraho|Madhya Pradesh
Pachmarhi|Madhya Pradesh
Raipur|Chhattisgarh
Bilaspur|Chhattisgarh
Ranchi|Jharkhand
Jamshedpur|Jharkhand
Patna|Bihar
Gaya|Bihar
Bodh Gaya|Bihar
Bhubaneswar|Odisha
Puri|Odisha
Cuttack|Odisha
Konark|Odisha
Guwahati|Assam
Dibrugarh|Assam
Kaziranga|Assam
Shillong|Meghalaya
Cherrapunji|Meghalaya
Imphal|Manipur
Aizawl|Mizoram
Kohima|Nagaland
Agartala|Tripura
Itanagar|Arunachal Pradesh
Tawang|Arunachal Pradesh
Gangtok|Sikkim
Pelling|Sikkim
Lachung|Sikkim
Chandigarh|Chandigarh
Amritsar|Punjab
Ludhiana|Punjab
Jalandhar|Punjab
Patiala|Punjab
Gurugram|Haryana
Faridabad|Haryana
Panipat|Haryana
Kurukshetra|Haryana
Shimla|Himachal Pradesh
Manali|Himachal Pradesh
Dharamshala|Himachal Pradesh
McLeod Ganj|Himachal Pradesh
Kasol|Himachal Pradesh
Kullu|Himachal Pradesh
Spiti (Kaza)|Himachal Pradesh
Dalhousie|Himachal Pradesh
Bir Billing|Himachal Pradesh
Kasauli|Himachal Pradesh
Dehradun|Uttarakhand
Rishikesh|Uttarakhand
Haridwar|Uttarakhand
Mussoorie|Uttarakhand
Nainital|Uttarakhand
Auli|Uttarakhand
Jim Corbett (Ramnagar)|Uttarakhand
Almora|Uttarakhand
Kedarnath|Uttarakhand
Badrinath|Uttarakhand
Srinagar|Jammu and Kashmir
Jammu|Jammu and Kashmir
Gulmarg|Jammu and Kashmir
Pahalgam|Jammu and Kashmir
Katra|Jammu and Kashmir
Leh|Ladakh
Nubra Valley|Ladakh
Kargil|Ladakh
Goa (Panaji)|Goa
Margao|Goa
Kochi|Kerala
Thiruvananthapuram|Kerala
Kozhikode|Kerala
Munnar|Kerala
Alleppey (Alappuzha)|Kerala
Thekkady|Kerala
Wayanad|Kerala
Varkala|Kerala
Kovalam|Kerala
Pondicherry|Puducherry
Port Blair|Andaman and Nicobar Islands
Havelock Island|Andaman and Nicobar Islands
Kavaratti|Lakshadweep
Daman|Dadra and Nagar Haveli and Daman and Diu
Silvassa|Dadra and Nagar Haveli and Daman and Diu
`;

const data = CITIES.trim()
  .split('\n')
  .map((line) => {
    const [name, state] = line.split('|');
    return { name, state };
  });

const prisma = new PrismaClient();

// Safe to run again: existing (name, state) pairs are skipped.
prisma.city
  .createMany({ data, skipDuplicates: true })
  .then(async ({ count }) => {
    console.log(`Seeded ${count} new cities (${data.length} in the list)`);
  })
  .finally(() => prisma.$disconnect());
