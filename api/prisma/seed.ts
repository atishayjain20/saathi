import { PrismaClient } from '@prisma/client';

// name | state | latitude | longitude (city centre, degrees). Metros, state capitals and popular travel destinations.
const CITIES = `
Delhi|Delhi|28.6562|77.2410
New Delhi|Delhi|28.6315|77.2167
Mumbai|Maharashtra|19.0760|72.8777
Pune|Maharashtra|18.5204|73.8567
Nagpur|Maharashtra|21.1458|79.0882
Nashik|Maharashtra|19.9975|73.7898
Aurangabad|Maharashtra|19.8762|75.3433
Lonavala|Maharashtra|18.7546|73.4062
Mahabaleshwar|Maharashtra|17.9237|73.6586
Kolhapur|Maharashtra|16.7050|74.2433
Bengaluru|Karnataka|12.9716|77.5946
Mysuru|Karnataka|12.2958|76.6394
Mangaluru|Karnataka|12.9141|74.8560
Hubballi|Karnataka|15.3647|75.1240
Hampi|Karnataka|15.3350|76.4600
Gokarna|Karnataka|14.5479|74.3188
Coorg (Madikeri)|Karnataka|12.4244|75.7382
Chikmagalur|Karnataka|13.3161|75.7720
Chennai|Tamil Nadu|13.0827|80.2707
Coimbatore|Tamil Nadu|11.0168|76.9558
Madurai|Tamil Nadu|9.9252|78.1198
Tiruchirappalli|Tamil Nadu|10.7905|78.7047
Ooty|Tamil Nadu|11.4102|76.6950
Kodaikanal|Tamil Nadu|10.2381|77.4892
Rameswaram|Tamil Nadu|9.2876|79.3129
Kanyakumari|Tamil Nadu|8.0883|77.5385
Thanjavur|Tamil Nadu|10.7870|79.1378
Salem|Tamil Nadu|11.6643|78.1460
Hyderabad|Telangana|17.3850|78.4867
Warangal|Telangana|17.9689|79.5941
Visakhapatnam|Andhra Pradesh|17.6868|83.2185
Vijayawada|Andhra Pradesh|16.5062|80.6480
Tirupati|Andhra Pradesh|13.6288|79.4192
Guntur|Andhra Pradesh|16.3067|80.4365
Kolkata|West Bengal|22.5726|88.3639
Siliguri|West Bengal|26.7271|88.3953
Darjeeling|West Bengal|27.0360|88.2627
Kalimpong|West Bengal|27.0594|88.4695
Durgapur|West Bengal|23.5204|87.3119
Asansol|West Bengal|23.6739|86.9524
Ahmedabad|Gujarat|23.0225|72.5714
Surat|Gujarat|21.1702|72.8311
Vadodara|Gujarat|22.3072|73.1812
Rajkot|Gujarat|22.3039|70.8022
Bhuj|Gujarat|23.2420|69.6669
Dwarka|Gujarat|22.2394|68.9678
Somnath|Gujarat|20.8880|70.4013
Jaipur|Rajasthan|26.9124|75.7873
Jodhpur|Rajasthan|26.2389|73.0243
Udaipur|Rajasthan|24.5854|73.7125
Jaisalmer|Rajasthan|26.9157|70.9083
Bikaner|Rajasthan|28.0229|73.3119
Pushkar|Rajasthan|26.4900|74.5513
Ajmer|Rajasthan|26.4499|74.6399
Mount Abu|Rajasthan|24.5926|72.7156
Kota|Rajasthan|25.2138|75.8648
Chittorgarh|Rajasthan|24.8887|74.6269
Ranthambore|Rajasthan|26.0200|76.5000
Lucknow|Uttar Pradesh|26.8467|80.9462
Kanpur|Uttar Pradesh|26.4499|80.3319
Varanasi|Uttar Pradesh|25.3176|82.9739
Agra|Uttar Pradesh|27.1767|78.0081
Prayagraj|Uttar Pradesh|25.4358|81.8463
Mathura|Uttar Pradesh|27.4924|77.6737
Vrindavan|Uttar Pradesh|27.5806|77.6996
Ayodhya|Uttar Pradesh|26.7922|82.1998
Noida|Uttar Pradesh|28.5355|77.3910
Ghaziabad|Uttar Pradesh|28.6692|77.4538
Meerut|Uttar Pradesh|28.9845|77.7064
Gorakhpur|Uttar Pradesh|26.7606|83.3732
Bhopal|Madhya Pradesh|23.2599|77.4126
Indore|Madhya Pradesh|22.7196|75.8577
Gwalior|Madhya Pradesh|26.2183|78.1828
Jabalpur|Madhya Pradesh|23.1815|79.9864
Ujjain|Madhya Pradesh|23.1765|75.7885
Khajuraho|Madhya Pradesh|24.8318|79.9199
Pachmarhi|Madhya Pradesh|22.4674|78.4346
Raipur|Chhattisgarh|21.2514|81.6296
Bilaspur|Chhattisgarh|22.0797|82.1409
Ranchi|Jharkhand|23.3441|85.3096
Jamshedpur|Jharkhand|22.8046|86.2029
Patna|Bihar|25.5941|85.1376
Gaya|Bihar|24.7955|85.0002
Bodh Gaya|Bihar|24.6961|84.9869
Bhubaneswar|Odisha|20.2961|85.8245
Puri|Odisha|19.8135|85.8312
Cuttack|Odisha|20.4625|85.8830
Konark|Odisha|19.8876|86.0945
Guwahati|Assam|26.1445|91.7362
Dibrugarh|Assam|27.4728|94.9120
Kaziranga|Assam|26.5775|93.1711
Shillong|Meghalaya|25.5788|91.8933
Cherrapunji|Meghalaya|25.2700|91.7320
Imphal|Manipur|24.8170|93.9368
Aizawl|Mizoram|23.7271|92.7176
Kohima|Nagaland|25.6751|94.1086
Agartala|Tripura|23.8315|91.2868
Itanagar|Arunachal Pradesh|27.0844|93.6053
Tawang|Arunachal Pradesh|27.5860|91.8594
Gangtok|Sikkim|27.3389|88.6065
Pelling|Sikkim|27.2989|88.2395
Lachung|Sikkim|27.6890|88.7425
Chandigarh|Chandigarh|30.7333|76.7794
Amritsar|Punjab|31.6340|74.8723
Ludhiana|Punjab|30.9010|75.8573
Jalandhar|Punjab|31.3260|75.5762
Patiala|Punjab|30.3398|76.3869
Gurugram|Haryana|28.4595|77.0266
Faridabad|Haryana|28.4089|77.3178
Panipat|Haryana|29.3909|76.9635
Kurukshetra|Haryana|29.9695|76.8783
Shimla|Himachal Pradesh|31.1048|77.1734
Manali|Himachal Pradesh|32.2396|77.1887
Dharamshala|Himachal Pradesh|32.2190|76.3234
McLeod Ganj|Himachal Pradesh|32.2426|76.3213
Kasol|Himachal Pradesh|32.0100|77.3150
Kullu|Himachal Pradesh|31.9592|77.1089
Spiti (Kaza)|Himachal Pradesh|32.2276|78.0710
Dalhousie|Himachal Pradesh|32.5373|75.9710
Bir Billing|Himachal Pradesh|32.0436|76.7219
Kasauli|Himachal Pradesh|30.8984|76.9657
Dehradun|Uttarakhand|30.3165|78.0322
Rishikesh|Uttarakhand|30.0869|78.2676
Haridwar|Uttarakhand|29.9457|78.1642
Mussoorie|Uttarakhand|30.4598|78.0644
Nainital|Uttarakhand|29.3919|79.4542
Auli|Uttarakhand|30.5268|79.5659
Jim Corbett (Ramnagar)|Uttarakhand|29.3944|79.1269
Almora|Uttarakhand|29.5971|79.6591
Kedarnath|Uttarakhand|30.7352|79.0669
Badrinath|Uttarakhand|30.7433|79.4938
Srinagar|Jammu and Kashmir|34.0837|74.7973
Jammu|Jammu and Kashmir|32.7266|74.8570
Gulmarg|Jammu and Kashmir|34.0484|74.3805
Pahalgam|Jammu and Kashmir|34.0161|75.3150
Katra|Jammu and Kashmir|32.9910|74.9317
Leh|Ladakh|34.1526|77.5771
Nubra Valley|Ladakh|34.5460|77.5600
Kargil|Ladakh|34.5539|76.1349
Goa (Panaji)|Goa|15.4909|73.8278
Margao|Goa|15.2832|73.9862
Kochi|Kerala|9.9312|76.2673
Thiruvananthapuram|Kerala|8.5241|76.9366
Kozhikode|Kerala|11.2588|75.7804
Munnar|Kerala|10.0889|77.0595
Alleppey (Alappuzha)|Kerala|9.4981|76.3388
Thekkady|Kerala|9.6026|77.1688
Wayanad|Kerala|11.6103|76.0830
Varkala|Kerala|8.7379|76.7163
Kovalam|Kerala|8.4004|76.9787
Pondicherry|Puducherry|11.9416|79.8083
Port Blair|Andaman and Nicobar Islands|11.6234|92.7265
Havelock Island|Andaman and Nicobar Islands|11.9740|92.9880
Kavaratti|Lakshadweep|10.5669|72.6420
Daman|Dadra and Nagar Haveli and Daman and Diu|20.3974|72.8328
Silvassa|Dadra and Nagar Haveli and Daman and Diu|20.2766|73.0169
`;

const data = CITIES.trim()
  .split('\n')
  .map((line) => {
    const [name, state, lat, lng] = line.split('|');
    return { name, state, lat: Number(lat), lng: Number(lng) };
  });

const prisma = new PrismaClient();

// Safe to run again: a city that exists (same name and state) only gets its coordinates refreshed.
prisma
  .$transaction(data.map(({ name, state, lat, lng }) => prisma.city.upsert({ where: { name_state: { name, state } }, create: { name, state, lat, lng }, update: { lat, lng } })))
  .then((cities) => {
    console.log(`Seeded ${cities.length} cities (${data.length} in the list)`);
  })
  .finally(() => prisma.$disconnect());
